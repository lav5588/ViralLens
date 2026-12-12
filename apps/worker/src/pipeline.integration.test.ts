import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  createDb,
  createDbPool,
  documentChunks,
  documents,
  documentVersions,
  processingJobs,
  users,
  type Database,
} from '@virallens/db';
import type { StorageService } from '@virallens/storage';
import type { Pool } from 'pg';
import type { WorkerConfig } from './config.js';
import type { EmbeddingProvider } from './embeddings.js';
import { EmbeddingProviderError } from './errors.js';
import { claimNextPendingJob, recoverStaleRunningJobs } from './job-repository.js';
import { runWorkerIteration, type WorkerDependencies } from './processor.js';

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim());

function createInMemoryStorage(): {
  service: StorageService;
  put(key: string, data: Buffer): void;
} {
  const objects = new Map<string, Buffer>();
  const service: StorageService = {
    async upload(input) {
      const key = input.key ?? `documents/${crypto.randomUUID()}.pdf`;
      const buf = Buffer.isBuffer(input.body)
        ? input.body
        : input.body instanceof Uint8Array
          ? Buffer.from(input.body)
          : Buffer.alloc(0);
      objects.set(key, buf);
      return { key, contentLength: buf.length };
    },
    async download(key) {
      const data = objects.get(key);
      if (!data) {
        throw new Error(`Object not found: ${key}`);
      }
      return {
        key,
        body: Readable.from([data]),
        contentType: 'application/pdf',
        contentLength: data.length,
      };
    },
    async delete(key) {
      objects.delete(key);
    },
    async exists(key) {
      return objects.has(key);
    },
    async checkHealth() {
      return { ok: true, bucket: 'in-memory' };
    },
  };

  return {
    service,
    put(key, data) {
      objects.set(key, data);
    },
  };
}

function createDeterministicEmbeddingProvider(dimensions = 1536): EmbeddingProvider {
  return {
    model: 'test-embedding-model',
    dimensions,
    maxBatchSize: 16,
    async embedBatch(texts: string[]): Promise<number[][]> {
      return texts.map((text, idx) => {
        const vec = new Array<number>(dimensions).fill(0);
        vec[0] = (text.length % 97) / 100 + 0.01;
        vec[1] = ((idx + 1) % 53) / 100;
        vec[dimensions - 1] = 0.5;
        return vec;
      });
    },
  };
}

function createTestConfig(overrides: Partial<WorkerConfig> = {}): WorkerConfig {
  return {
    workerId: `test-worker-${crypto.randomUUID().slice(0, 8)}`,
    pollIntervalMs: 100,
    leaseDurationMs: 30_000,
    staleCheckIntervalMs: 5_000,
    maxJobAttempts: 3,
    chunkMaxTokens: 120,
    chunkOverlapTokens: 20,
    embeddingBatchSize: 16,
    embeddingMaxRetries: 1,
    embeddingRetryBaseMs: 1,
    embeddingModel: 'test-embedding-model',
    embeddingDimensions: 1536,
    aiApiKey: 'test-key',
    aiBaseUrl: 'https://api.openai.com/v1',
    ...overrides,
  };
}

async function createSamplePdf(textLines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]);
  page.drawText('1. Test Document Heading', { x: 50, y: 740, size: 16, font: bold });
  let y = 700;
  for (const line of textLines) {
    page.drawText(line, { x: 50, y, size: 12, font });
    y -= 20;
  }
  return Buffer.from(await doc.save());
}

async function createBlankPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  return Buffer.from(await doc.save());
}

describe('worker PDF ingestion pipeline integration', { skip: !hasDatabase }, () => {
  let pool: Pool;
  let db: Database;
  let embeddingDimensions = 1536;
  const createdUserIds: string[] = [];

  before(async () => {
    pool = createDbPool();
    db = createDb(pool);
    const res = await pool.query<{ type_name: string }>(
      `SELECT format_type(a.atttypid, a.atttypmod) AS type_name
       FROM pg_attribute a
       JOIN pg_class c ON a.attrelid = c.oid
       WHERE c.relname = 'document_chunks' AND a.attname = 'embedding'`,
    );
    const match = res.rows[0]?.type_name?.match(/^vector\((\d+)\)$/);
    if (match?.[1]) {
      embeddingDimensions = Number(match[1]);
    }
  });

  after(async () => {
    for (const userId of createdUserIds) {
      await db.delete(users).where(eq(users.id, userId));
    }
    await pool.end();
  });

  async function seedUserAndDocument(title = 'Test PDF'): Promise<{
    userId: string;
    documentId: string;
  }> {
    const [user] = await db
      .insert(users)
      .values({
        email: `worker-test-${crypto.randomUUID()}@example.com`,
        passwordHash: 'not-used-in-worker-test',
        name: 'Worker Test',
      })
      .returning({ id: users.id });
    createdUserIds.push(user!.id);

    const [doc] = await db
      .insert(documents)
      .values({
        userId: user!.id,
        title,
      })
      .returning({ id: documents.id });

    return { userId: user!.id, documentId: doc!.id };
  }

  async function seedVersionAndJob(input: {
    userId: string;
    documentId: string;
    versionNumber: number;
    storageKey: string;
    fileSizeBytes: number;
  }): Promise<{ versionId: string; jobId: string }> {
    const [version] = await db
      .insert(documentVersions)
      .values({
        documentId: input.documentId,
        userId: input.userId,
        versionNumber: input.versionNumber,
        originalFilename: `v${String(input.versionNumber)}.pdf`,
        storageKey: input.storageKey,
        mimeType: 'application/pdf',
        fileSizeBytes: input.fileSizeBytes,
        status: 'UPLOADED',
      })
      .returning({ id: documentVersions.id });

    const [job] = await db
      .insert(processingJobs)
      .values({
        documentVersionId: version!.id,
        userId: input.userId,
        status: 'PENDING',
      })
      .returning({ id: processingJobs.id });

    return { versionId: version!.id, jobId: job!.id };
  }

  it('processes PDF -> chunks -> embeddings, promotes currentVersionId, and never logs document text', async () => {
    const { userId, documentId } = await seedUserAndDocument('Pipeline Success');
    const secretSentinel = 'CONFIDENTIAL_SENTINEL_TEXT_DO_NOT_LOG_98765';
    const pdfBuffer = await createSamplePdf([
      secretSentinel,
      'This document verifies end-to-end PDF extraction, chunking, and embedding storage.',
    ]);

    const storage = createInMemoryStorage();
    const storageKey = `documents/${crypto.randomUUID()}.pdf`;
    storage.put(storageKey, pdfBuffer);

    const { versionId, jobId } = await seedVersionAndJob({
      userId,
      documentId,
      versionNumber: 1,
      storageKey,
      fileSizeBytes: pdfBuffer.length,
    });

    const loggedLines: string[] = [];
    const origInfo = console.info;
    const origWarn = console.warn;
    const origError = console.error;
    console.info = (...args: unknown[]) => {
      loggedLines.push(args.map(String).join(' '));
    };
    console.warn = (...args: unknown[]) => {
      loggedLines.push(args.map(String).join(' '));
    };
    console.error = (...args: unknown[]) => {
      loggedLines.push(args.map(String).join(' '));
    };

    try {
      const deps: WorkerDependencies = {
        db,
        storage: storage.service,
        embeddingProvider: createDeterministicEmbeddingProvider(embeddingDimensions),
        config: createTestConfig({ embeddingDimensions }),
      };

      const processed = await runWorkerIteration(deps);
      assert.equal(processed, true);
    } finally {
      console.info = origInfo;
      console.warn = origWarn;
      console.error = origError;
    }

    for (const line of loggedLines) {
      assert.ok(!line.includes(secretSentinel), 'Extracted document text must never be logged');
    }

    const [docRow] = await db.select().from(documents).where(eq(documents.id, documentId));
    assert.equal(docRow?.currentVersionId, versionId);

    const [verRow] = await db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.id, versionId));
    assert.equal(verRow?.status, 'COMPLETED');
    assert.equal(verRow?.pageCount, 1);

    const [jobRow] = await db.select().from(processingJobs).where(eq(processingJobs.id, jobId));
    assert.equal(jobRow?.status, 'COMPLETED');
    assert.equal(jobRow?.leaseExpiresAt, null);

    const chunks = await db
      .select()
      .from(documentChunks)
      .where(eq(documentChunks.documentVersionId, versionId));
    assert.ok(chunks.length >= 1);
    assert.equal(chunks[0]!.pageStart, 1);
    assert.equal(chunks[0]!.pageEnd, 1);
    assert.equal(chunks[0]!.embedding?.length, embeddingDimensions);
  });

  it('keeps version 1 current when version 2 fails as a scanned/empty PDF', async () => {
    const { userId, documentId } = await seedUserAndDocument('Version Isolation');
    const storage = createInMemoryStorage();

    const v1Pdf = await createSamplePdf(['Version 1 valid content for retrieval.']);
    const v1Key = `documents/${crypto.randomUUID()}.pdf`;
    storage.put(v1Key, v1Pdf);

    const v1 = await seedVersionAndJob({
      userId,
      documentId,
      versionNumber: 1,
      storageKey: v1Key,
      fileSizeBytes: v1Pdf.length,
    });

    const deps: WorkerDependencies = {
      db,
      storage: storage.service,
      embeddingProvider: createDeterministicEmbeddingProvider(embeddingDimensions),
      config: createTestConfig({ embeddingDimensions }),
    };

    assert.equal(await runWorkerIteration(deps), true);

    const v2Pdf = await createBlankPdf();
    const v2Key = `documents/${crypto.randomUUID()}.pdf`;
    storage.put(v2Key, v2Pdf);

    const v2 = await seedVersionAndJob({
      userId,
      documentId,
      versionNumber: 2,
      storageKey: v2Key,
      fileSizeBytes: v2Pdf.length,
    });

    assert.equal(await runWorkerIteration(deps), true);

    const [docRow] = await db.select().from(documents).where(eq(documents.id, documentId));
    assert.equal(docRow?.currentVersionId, v1.versionId);

    const [v2Row] = await db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.id, v2.versionId));
    assert.equal(v2Row?.status, 'FAILED');
    assert.match(v2Row?.errorMessage ?? '', /empty or scanned/i);

    const [v2JobRow] = await db
      .select()
      .from(processingJobs)
      .where(eq(processingJobs.id, v2.jobId));
    assert.equal(v2JobRow?.status, 'FAILED');
  });

  it('is idempotent on retry and does not duplicate chunks', async () => {
    const { userId, documentId } = await seedUserAndDocument('Retry Idempotency');
    const storage = createInMemoryStorage();

    const pdfBuffer = await createSamplePdf([
      'Idempotent ingestion ensures retries never duplicate chunks in PostgreSQL.',
    ]);
    const storageKey = `documents/${crypto.randomUUID()}.pdf`;
    storage.put(storageKey, pdfBuffer);

    const { versionId, jobId } = await seedVersionAndJob({
      userId,
      documentId,
      versionNumber: 1,
      storageKey,
      fileSizeBytes: pdfBuffer.length,
    });

    // Seed a stale partial chunk to simulate a crashed prior write
    await db.insert(documentChunks).values({
      documentId,
      documentVersionId: versionId,
      userId,
      chunkIndex: 0,
      content: 'stale partial chunk',
      pageStart: 1,
      pageEnd: 1,
      tokenCount: 4,
      metadata: {},
    });

    let shouldFail = true;
    const flakyProvider: EmbeddingProvider = {
      model: 'flaky-model',
      dimensions: embeddingDimensions,
      maxBatchSize: 16,
      async embedBatch(texts: string[]): Promise<number[][]> {
        if (shouldFail) {
          shouldFail = false;
          throw new EmbeddingProviderError('Transient 503', {
            retryable: true,
            statusCode: 503,
          });
        }
        return createDeterministicEmbeddingProvider(embeddingDimensions).embedBatch(texts);
      },
    };

    const deps: WorkerDependencies = {
      db,
      storage: storage.service,
      embeddingProvider: flakyProvider,
      config: createTestConfig({
        embeddingDimensions,
        embeddingMaxRetries: 0,
        maxJobAttempts: 3,
      }),
    };

    // Attempt 1 fails with retryable error -> requeued to PENDING
    assert.equal(await runWorkerIteration(deps), true);
    const [afterAttempt1] = await db
      .select()
      .from(processingJobs)
      .where(eq(processingJobs.id, jobId));
    assert.equal(afterAttempt1?.status, 'PENDING');
    assert.equal(afterAttempt1?.attempts, 1);

    // Attempt 2 succeeds and replaces any stale chunks cleanly
    assert.equal(await runWorkerIteration(deps), true);
    const [afterAttempt2] = await db
      .select()
      .from(processingJobs)
      .where(eq(processingJobs.id, jobId));
    assert.equal(afterAttempt2?.status, 'COMPLETED');
    assert.equal(afterAttempt2?.attempts, 2);

    const chunks = await db
      .select()
      .from(documentChunks)
      .where(eq(documentChunks.documentVersionId, versionId));
    assert.equal(chunks.length, 1);
    assert.ok(!chunks[0]!.content.includes('stale partial chunk'));
  });

  it('prevents two concurrent workers from claiming the same pending job', async () => {
    const { userId, documentId } = await seedUserAndDocument('Concurrent Claim');
    const storageKey = `documents/${crypto.randomUUID()}.pdf`;
    const { jobId } = await seedVersionAndJob({
      userId,
      documentId,
      versionNumber: 1,
      storageKey,
      fileSizeBytes: 100,
    });

    const [claim1, claim2] = await Promise.all([
      claimNextPendingJob(db, { workerId: 'worker-a', leaseDurationMs: 30_000 }),
      claimNextPendingJob(db, { workerId: 'worker-b', leaseDurationMs: 30_000 }),
    ]);

    const claimed = [claim1, claim2].filter((c) => c !== null);
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0]!.jobId, jobId);
  });

  it('recovers stale RUNNING jobs with expired leases (requeues below maxAttempts, fails at maxAttempts)', async () => {
    const { userId, documentId } = await seedUserAndDocument('Stale Recovery');

    const v1 = await seedVersionAndJob({
      userId,
      documentId,
      versionNumber: 1,
      storageKey: `documents/${crypto.randomUUID()}.pdf`,
      fileSizeBytes: 100,
    });
    const v2 = await seedVersionAndJob({
      userId,
      documentId,
      versionNumber: 2,
      storageKey: `documents/${crypto.randomUUID()}.pdf`,
      fileSizeBytes: 100,
    });

    // Simulate v1 job RUNNING with expired lease and attempts=1 (< maxAttempts=3)
    await db.execute(sql`
      UPDATE processing_jobs
      SET status = 'RUNNING',
          attempts = 1,
          worker_id = 'dead-worker-1',
          lease_expires_at = now() - interval '1 minute'
      WHERE id = ${v1.jobId}::uuid
    `);

    // Simulate v2 job RUNNING with expired lease and attempts=3 (>= maxAttempts=3)
    await db.execute(sql`
      UPDATE processing_jobs
      SET status = 'RUNNING',
          attempts = 3,
          worker_id = 'dead-worker-2',
          lease_expires_at = now() - interval '1 minute'
      WHERE id = ${v2.jobId}::uuid
    `);

    const recovery = await recoverStaleRunningJobs(db, { maxAttempts: 3 });
    assert.equal(recovery.requeued, 1);
    assert.equal(recovery.failed, 1);

    const [job1] = await db.select().from(processingJobs).where(eq(processingJobs.id, v1.jobId));
    assert.equal(job1?.status, 'PENDING');
    assert.equal(job1?.leaseExpiresAt, null);

    const [job2] = await db.select().from(processingJobs).where(eq(processingJobs.id, v2.jobId));
    assert.equal(job2?.status, 'FAILED');

    const [ver2] = await db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.id, v2.versionId));
    assert.equal(ver2?.status, 'FAILED');
  });
});
