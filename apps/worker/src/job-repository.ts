import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  documentChunks,
  documents,
  documentVersions,
  processingJobs,
  withTransaction,
  type Database,
} from '@virallens/db';
import type { DocumentChunkInput } from './chunker.js';

export interface ClaimedJob {
  jobId: string;
  documentVersionId: string;
  documentId: string;
  userId: string;
  storageKey: string;
  attempts: number;
  leaseExpiresAt: Date;
}

export interface EmbeddedChunkInput extends DocumentChunkInput {
  embedding: number[];
}

/**
 * Atomically claims the oldest PENDING job using FOR UPDATE SKIP LOCKED so concurrent
 * workers cannot claim the same job.
 */
export async function claimNextPendingJob(
  db: Database,
  options: { workerId: string; leaseDurationMs: number },
): Promise<ClaimedJob | null> {
  return withTransaction(db, async (tx) => {
    const claimedResult = await tx.execute<{
      job_id: string;
      document_version_id: string;
      user_id: string;
      attempts: number;
      lease_expires_at: Date | string;
    }>(sql`
      WITH next_job AS (
        SELECT id
        FROM processing_jobs
        WHERE status = 'PENDING'
        ORDER BY created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE processing_jobs AS pj
      SET status = 'RUNNING',
          attempts = pj.attempts + 1,
          started_at = COALESCE(pj.started_at, now()),
          lease_expires_at = now() + (${options.leaseDurationMs}::bigint * interval '1 millisecond'),
          worker_id = ${options.workerId},
          error_message = NULL
      FROM next_job
      WHERE pj.id = next_job.id
      RETURNING
        pj.id AS job_id,
        pj.document_version_id,
        pj.user_id,
        pj.attempts,
        pj.lease_expires_at
    `);

    const row = claimedResult.rows[0];
    if (!row) {
      return null;
    }

    const [versionRow] = await tx
      .update(documentVersions)
      .set({
        status: 'PROCESSING',
        errorMessage: null,
      })
      .where(
        and(
          eq(documentVersions.id, row.document_version_id),
          eq(documentVersions.userId, row.user_id),
        ),
      )
      .returning({
        documentId: documentVersions.documentId,
        storageKey: documentVersions.storageKey,
      });

    if (!versionRow) {
      throw new Error(`Document version ${row.document_version_id} not found for claimed job`);
    }

    return {
      jobId: row.job_id,
      documentVersionId: row.document_version_id,
      documentId: versionRow.documentId,
      userId: row.user_id,
      storageKey: versionRow.storageKey,
      attempts: Number(row.attempts),
      leaseExpiresAt:
        row.lease_expires_at instanceof Date
          ? row.lease_expires_at
          : new Date(row.lease_expires_at),
    };
  });
}

/**
 * Extends the lease of a RUNNING job currently owned by `workerId`.
 */
export async function renewJobLease(
  db: Database,
  options: { jobId: string; workerId: string; leaseDurationMs: number },
): Promise<boolean> {
  const result = await db.execute<{ id: string }>(sql`
    UPDATE processing_jobs
    SET lease_expires_at = now() + (${options.leaseDurationMs}::bigint * interval '1 millisecond')
    WHERE id = ${options.jobId}::uuid
      AND worker_id = ${options.workerId}
      AND status = 'RUNNING'
    RETURNING id
  `);

  return result.rows.length > 0;
}

/**
 * Recovers RUNNING jobs whose lease has expired. Jobs below `maxAttempts` are requeued
 * to PENDING; jobs at or above `maxAttempts` are marked FAILED without promoting currentVersionId.
 */
export async function recoverStaleRunningJobs(
  db: Database,
  options: { maxAttempts: number },
): Promise<{ requeued: number; failed: number }> {
  return withTransaction(db, async (tx) => {
    const staleResult = await tx.execute<{
      id: string;
      document_version_id: string;
      user_id: string;
      attempts: number;
    }>(sql`
      SELECT id, document_version_id, user_id, attempts
      FROM processing_jobs
      WHERE status = 'RUNNING'
        AND lease_expires_at IS NOT NULL
        AND lease_expires_at < now()
      FOR UPDATE SKIP LOCKED
    `);

    if (staleResult.rows.length === 0) {
      return { requeued: 0, failed: 0 };
    }

    const toRequeue = staleResult.rows.filter((r) => Number(r.attempts) < options.maxAttempts);
    const toFail = staleResult.rows.filter((r) => Number(r.attempts) >= options.maxAttempts);

    if (toRequeue.length > 0) {
      const requeueJobIds = toRequeue.map((r) => r.id);
      const requeueVersionIds = toRequeue.map((r) => r.document_version_id);

      await tx
        .update(processingJobs)
        .set({
          status: 'PENDING',
          leaseExpiresAt: null,
          workerId: null,
          errorMessage: 'Recovered after worker lease expired',
        })
        .where(inArray(processingJobs.id, requeueJobIds));

      await tx
        .update(documentVersions)
        .set({
          status: 'UPLOADED',
          errorMessage: 'Recovered after worker lease expired',
        })
        .where(inArray(documentVersions.id, requeueVersionIds));
    }

    if (toFail.length > 0) {
      const failJobIds = toFail.map((r) => r.id);
      const failVersionIds = toFail.map((r) => r.document_version_id);
      const now = new Date();
      const timeoutMsg = 'Exceeded maximum processing attempts after lease timeout';

      await tx
        .update(processingJobs)
        .set({
          status: 'FAILED',
          completedAt: now,
          leaseExpiresAt: null,
          workerId: null,
          errorMessage: timeoutMsg,
        })
        .where(inArray(processingJobs.id, failJobIds));

      await tx
        .update(documentVersions)
        .set({
          status: 'FAILED',
          processedAt: now,
          errorMessage: timeoutMsg,
        })
        .where(inArray(documentVersions.id, failVersionIds));
    }

    return {
      requeued: toRequeue.length,
      failed: toFail.length,
    };
  });
}

/**
 * Atomically replaces chunks for the version, marks version/job COMPLETED, and promotes
 * `documents.current_version_id` in the same transaction.
 */
export async function completeJobSuccess(
  db: Database,
  input: {
    jobId: string;
    documentVersionId: string;
    documentId: string;
    userId: string;
    pageCount: number;
    chunks: EmbeddedChunkInput[];
  },
): Promise<void> {
  await withTransaction(db, async (tx) => {
    // Idempotency: remove any partial/previous chunks for this version before inserting.
    await tx
      .delete(documentChunks)
      .where(eq(documentChunks.documentVersionId, input.documentVersionId));

    const insertBatchSize = 100;
    for (let i = 0; i < input.chunks.length; i += insertBatchSize) {
      const batch = input.chunks.slice(i, i + insertBatchSize);
      await tx.insert(documentChunks).values(
        batch.map((chunk) => ({
          documentId: input.documentId,
          documentVersionId: input.documentVersionId,
          userId: input.userId,
          chunkIndex: chunk.chunkIndex,
          content: chunk.content,
          pageStart: chunk.pageStart,
          pageEnd: chunk.pageEnd,
          tokenCount: chunk.tokenCount,
          embedding: chunk.embedding,
          metadata: chunk.metadata,
        })),
      );
    }

    const now = new Date();

    await tx
      .update(documentVersions)
      .set({
        status: 'COMPLETED',
        pageCount: input.pageCount,
        processedAt: now,
        errorMessage: null,
      })
      .where(
        and(
          eq(documentVersions.id, input.documentVersionId),
          eq(documentVersions.userId, input.userId),
        ),
      );

    await tx
      .update(processingJobs)
      .set({
        status: 'COMPLETED',
        completedAt: now,
        leaseExpiresAt: null,
        workerId: null,
        errorMessage: null,
      })
      .where(eq(processingJobs.id, input.jobId));

    await tx
      .update(documents)
      .set({
        currentVersionId: input.documentVersionId,
        updatedAt: now,
      })
      .where(and(eq(documents.id, input.documentId), eq(documents.userId, input.userId)));
  });
}

/**
 * Records a processing failure. Retryable errors below `maxAttempts` requeue the job;
 * otherwise the job and version are marked FAILED and `documents.current_version_id` is untouched.
 */
export async function failJob(
  db: Database,
  input: {
    jobId: string;
    documentVersionId: string;
    errorMessage: string;
    retryable: boolean;
    attempts: number;
    maxAttempts: number;
  },
): Promise<'requeued' | 'failed'> {
  return withTransaction(db, async (tx) => {
    if (input.retryable && input.attempts < input.maxAttempts) {
      await tx
        .update(processingJobs)
        .set({
          status: 'PENDING',
          leaseExpiresAt: null,
          workerId: null,
          errorMessage: input.errorMessage,
        })
        .where(eq(processingJobs.id, input.jobId));

      await tx
        .update(documentVersions)
        .set({
          status: 'UPLOADED',
          errorMessage: input.errorMessage,
        })
        .where(eq(documentVersions.id, input.documentVersionId));

      return 'requeued';
    }

    const now = new Date();

    await tx
      .update(processingJobs)
      .set({
        status: 'FAILED',
        completedAt: now,
        leaseExpiresAt: null,
        workerId: null,
        errorMessage: input.errorMessage,
      })
      .where(eq(processingJobs.id, input.jobId));

    await tx
      .update(documentVersions)
      .set({
        status: 'FAILED',
        processedAt: now,
        errorMessage: input.errorMessage,
      })
      .where(eq(documentVersions.id, input.documentVersionId));

    return 'failed';
  });
}
