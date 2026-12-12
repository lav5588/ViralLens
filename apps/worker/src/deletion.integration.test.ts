import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { eq, inArray, sql } from 'drizzle-orm';
import {
  createDb,
  createDbPool,
  documentChunks,
  documentDeletionJobs,
  documents,
  documentVersions,
  processingJobs,
  runMigrations,
  users,
  type Database,
} from '@virallens/db';
import type {
  DownloadObjectResult,
  StorageHealthCheckResult,
  StorageService,
  UploadObjectInput,
  UploadObjectResult,
} from '@virallens/storage';
import type { Pool } from 'pg';
import { completeJobSuccess, processNextDeletionJob } from './job-repository.js';

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim());

class TestStorageService implements StorageService {
  readonly objects = new Map<string, Buffer>();

  async upload(input: UploadObjectInput): Promise<UploadObjectResult> {
    const key = input.key ?? `documents/${crypto.randomUUID()}.pdf`;
    const buf = Buffer.isBuffer(input.body)
      ? Buffer.from(input.body)
      : input.body instanceof Uint8Array
        ? Buffer.from(input.body)
        : Buffer.alloc(0);
    this.objects.set(key, buf);
    return { key, contentLength: buf.length };
  }

  async download(key: string): Promise<DownloadObjectResult> {
    const buf = this.objects.get(key);
    if (!buf) {
      throw new Error(`Missing object: ${key}`);
    }
    return {
      key,
      body: Readable.from([buf]),
      contentType: 'application/pdf',
      contentLength: buf.length,
    };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async checkHealth(): Promise<StorageHealthCheckResult> {
    return { ok: true, bucket: 'worker-del-test' };
  }
}

describe('worker deletion outbox & job cancellation integration', { skip: !hasDatabase }, () => {
  let pool: Pool;
  let db: Database;
  let dimensions = 1536;
  const createdUserIds: string[] = [];

  before(async () => {
    pool = createDbPool();
    db = createDb(pool);
    await runMigrations(pool, { embeddingDimensions: dimensions });

    const dimResult = await db.execute<{ type_name: string }>(sql`
      SELECT format_type(a.atttypid, a.atttypmod) AS type_name
      FROM pg_attribute a
      WHERE a.attrelid = 'document_chunks'::regclass
        AND a.attname = 'embedding'
        AND NOT a.attisdropped
    `);
    const dimMatch = /^vector\((\d+)\)$/.exec(dimResult.rows[0]?.type_name ?? '');
    if (dimMatch?.[1]) {
      dimensions = Number(dimMatch[1]);
    }
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      await db
        .delete(documentDeletionJobs)
        .where(inArray(documentDeletionJobs.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await pool.end();
  });

  it('retries due deletion outbox jobs and skips promotion for cancelled jobs', async () => {
    const [user] = await db
      .insert(users)
      .values({
        name: 'worker-del',
        email: `worker-del-${crypto.randomUUID()}@example.com`,
        passwordHash: 'hash',
      })
      .returning({ id: users.id });
    const userId = user!.id;
    createdUserIds.push(userId);

    const storage = new TestStorageService();
    const key = `documents/${crypto.randomUUID()}.pdf`;
    await storage.upload({ key, body: Buffer.from('pdf'), contentType: 'application/pdf' });

    // 1. Test that completeJobSuccess returns 'cancelled' if document was marked deleted
    const [doc] = await db
      .insert(documents)
      .values({ userId, title: 'Cancelled Doc', deletedAt: new Date() })
      .returning();
    const [ver] = await db
      .insert(documentVersions)
      .values({
        documentId: doc!.id,
        userId,
        versionNumber: 1,
        originalFilename: 'cancelled.pdf',
        storageKey: key,
        mimeType: 'application/pdf',
        fileSizeBytes: 3,
        status: 'PROCESSING',
      })
      .returning();
    const [job] = await db
      .insert(processingJobs)
      .values({
        documentVersionId: ver!.id,
        userId,
        status: 'CANCELLED',
        attempts: 1,
        completedAt: new Date(),
      })
      .returning();

    const completion = await completeJobSuccess(db, {
      jobId: job!.id,
      documentVersionId: ver!.id,
      documentId: doc!.id,
      userId,
      pageCount: 1,
      chunks: [
        {
          chunkIndex: 0,
          content: 'Should not persist',
          pageStart: 1,
          pageEnd: 1,
          tokenCount: 3,
          metadata: {
            pages: [1],
            headings: [],
            tables: [],
            blockTypes: ['paragraph'],
          },
          embedding: new Array<number>(dimensions).fill(0).map((_, i) => (i === 0 ? 1 : 0)),
        },
      ],
    });
    assert.equal(completion, 'cancelled');

    const persistedChunks = await db
      .select()
      .from(documentChunks)
      .where(eq(documentChunks.documentVersionId, ver!.id));
    assert.equal(persistedChunks.length, 0);

    // 2. Test that worker processNextDeletionJob picks up a FAILED due outbox job and completes it
    const [delJob] = await db
      .insert(documentDeletionJobs)
      .values({
        documentId: doc!.id,
        userId,
        status: 'FAILED',
        storageKeys: [key],
        attempts: 1,
        lastError: 'Temporary S3 outage',
        nextRetryAt: new Date(Date.now() - 1000),
      })
      .returning();

    const processed = await processNextDeletionJob(db, storage);
    assert.equal(processed, true);
    assert.equal(await storage.exists(key), false);

    const [updatedDelJob] = await db
      .select()
      .from(documentDeletionJobs)
      .where(eq(documentDeletionJobs.id, delJob!.id));
    assert.equal(updatedDelJob?.status, 'COMPLETED');
    assert.ok(updatedDelJob?.dbCleanedAt);
    assert.ok(updatedDelJob?.storageCleanedAt);
  });
});
