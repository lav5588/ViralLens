import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import {
  conversations,
  createDb,
  createDbPool,
  documentChunks,
  documentDeletionJobs,
  documents,
  documentVersions,
  messages,
  messageSources,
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
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { PostgresConversationStore } from './chat/index.js';
import { PostgresDocumentStore } from './documents/store.js';
import { PostgresRetrievalService } from './retrieval/index.js';

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim());

function makeBasisVector(index: number, dimensions: number): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  vec[index] = 1;
  return vec;
}

class ControlledStorageService implements StorageService {
  readonly objects = new Map<string, Buffer>();
  failNextDelete = false;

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
    if (this.failNextDelete) {
      this.failNextDelete = false;
      throw new Error('Simulated S3 failure');
    }
    this.objects.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async checkHealth(): Promise<StorageHealthCheckResult> {
    return { ok: true, bucket: 'integration-test' };
  }
}

describe('Postgres document deletion integration', { skip: !hasDatabase }, () => {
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

  async function createTestUser(label: string): Promise<string> {
    const [user] = await db
      .insert(users)
      .values({
        name: label,
        email: `${label}-${crypto.randomUUID()}@example.com`,
        passwordHash: 'hash',
      })
      .returning({ id: users.id });
    createdUserIds.push(user!.id);
    return user!.id;
  }

  it('deletes document, versions, jobs, chunks, storage objects, and applies citation/message policy', async () => {
    const userA = await createTestUser('del-owner');
    const userB = await createTestUser('del-other');
    const store = new PostgresDocumentStore(() => db);
    const retrieval = new PostgresRetrievalService(() => db, {
      embeddingDimensions: dimensions,
      defaultSearchMode: 'exact',
    });
    const convStore = new PostgresConversationStore(() => db);
    const storage = new ControlledStorageService();

    // Create Doc 1 (with 2 versions and 2 storage objects) and Doc 2 (surviving doc)
    const key1v1 = `documents/${crypto.randomUUID()}.pdf`;
    const key1v2 = `documents/${crypto.randomUUID()}.pdf`;
    const key2v1 = `documents/${crypto.randomUUID()}.pdf`;
    await storage.upload({ key: key1v1, body: Buffer.from('v1'), contentType: 'application/pdf' });
    await storage.upload({ key: key1v2, body: Buffer.from('v2'), contentType: 'application/pdf' });
    await storage.upload({ key: key2v1, body: Buffer.from('d2'), contentType: 'application/pdf' });

    const doc1Upload = await store.createDocumentWithInitialVersion({
      userId: userA,
      title: 'Doc To Delete',
      originalFilename: 'doc1.pdf',
      storageKey: key1v1,
      mimeType: 'application/pdf',
      fileSizeBytes: 2,
      checksum: 'chk1',
    });
    const doc1V2 = await store.addDocumentVersion({
      userId: userA,
      documentId: doc1Upload.document.id,
      originalFilename: 'doc1-v2.pdf',
      storageKey: key1v2,
      mimeType: 'application/pdf',
      fileSizeBytes: 2,
      checksum: 'chk2',
    });
    const doc2Upload = await store.createDocumentWithInitialVersion({
      userId: userA,
      title: 'Surviving Doc',
      originalFilename: 'doc2.pdf',
      storageKey: key2v1,
      mimeType: 'application/pdf',
      fileSizeBytes: 2,
      checksum: 'chk3',
    });

    // Mark doc1 v1 COMPLETED and doc1 v2 RUNNING (in-flight job), doc2 v1 COMPLETED
    await db
      .update(documentVersions)
      .set({ status: 'COMPLETED', pageCount: 1, processedAt: new Date() })
      .where(eq(documentVersions.id, doc1Upload.version.id));
    await db
      .update(documents)
      .set({ currentVersionId: doc1Upload.version.id })
      .where(eq(documents.id, doc1Upload.document.id));
    await db
      .update(processingJobs)
      .set({ status: 'COMPLETED', completedAt: new Date() })
      .where(eq(processingJobs.id, doc1Upload.job.id));

    await db
      .update(processingJobs)
      .set({ status: 'RUNNING', startedAt: new Date() })
      .where(eq(processingJobs.id, doc1V2.job.id));

    await db
      .update(documentVersions)
      .set({ status: 'COMPLETED', pageCount: 1, processedAt: new Date() })
      .where(eq(documentVersions.id, doc2Upload.version.id));
    await db
      .update(documents)
      .set({ currentVersionId: doc2Upload.version.id })
      .where(eq(documents.id, doc2Upload.document.id));

    const [chunk1] = await db
      .insert(documentChunks)
      .values({
        documentId: doc1Upload.document.id,
        documentVersionId: doc1Upload.version.id,
        userId: userA,
        chunkIndex: 0,
        content: 'Evidence exclusively from doc 1',
        pageStart: 1,
        pageEnd: 1,
        tokenCount: 6,
        embedding: makeBasisVector(0, dimensions),
      })
      .returning();

    const [chunk2] = await db
      .insert(documentChunks)
      .values({
        documentId: doc2Upload.document.id,
        documentVersionId: doc2Upload.version.id,
        userId: userA,
        chunkIndex: 0,
        content: 'Evidence from surviving doc 2',
        pageStart: 1,
        pageEnd: 1,
        tokenCount: 6,
        embedding: makeBasisVector(1, dimensions),
      })
      .returning();

    // Create a conversation scoped to Doc 1 with:
    // Turn 1: User + Assistant citing ONLY Doc 1 (should be deleted)
    // Turn 2: User + Assistant citing BOTH Doc 1 and Doc 2 (should be preserved with only Doc 2 citation)
    const conv = await convStore.createConversation({
      userId: userA,
      title: 'Test Conversation',
      selectedDocumentId: doc1Upload.document.id,
      selectedVersionId: doc1Upload.version.id,
    });

    await convStore.appendMessageExchange({
      userId: userA,
      conversationId: conv.id,
      userContent: 'Question about doc 1 only',
      assistantContent: 'Answer from doc 1 only',
      citedChunks: [
        {
          chunkId: chunk1!.id,
          documentId: doc1Upload.document.id,
          documentTitle: 'Doc To Delete',
          documentVersionId: doc1Upload.version.id,
          versionNumber: 1,
          chunkIndex: 0,
          content: chunk1!.content,
          pageStart: 1,
          pageEnd: 1,
          tokenCount: 6,
          metadata: {},
          cosineDistance: 0.05,
          similarityScore: 0.95,
        },
      ],
    });

    await convStore.appendMessageExchange({
      userId: userA,
      conversationId: conv.id,
      userContent: 'Question about both docs',
      assistantContent: 'Answer combining doc 1 and doc 2',
      citedChunks: [
        {
          chunkId: chunk1!.id,
          documentId: doc1Upload.document.id,
          documentTitle: 'Doc To Delete',
          documentVersionId: doc1Upload.version.id,
          versionNumber: 1,
          chunkIndex: 0,
          content: chunk1!.content,
          pageStart: 1,
          pageEnd: 1,
          tokenCount: 6,
          metadata: {},
          cosineDistance: 0.05,
          similarityScore: 0.95,
        },
        {
          chunkId: chunk2!.id,
          documentId: doc2Upload.document.id,
          documentTitle: 'Surviving Doc',
          documentVersionId: doc2Upload.version.id,
          versionNumber: 1,
          chunkIndex: 0,
          content: chunk2!.content,
          pageStart: 1,
          pageEnd: 1,
          tokenCount: 6,
          metadata: {},
          cosineDistance: 0.1,
          similarityScore: 0.9,
        },
      ],
    });

    // Cross-user delete attempt fails and leaves everything intact
    const crossResult = await store.deleteDocument({
      userId: userB,
      documentId: doc1Upload.document.id,
      storageService: storage,
    });
    assert.equal(crossResult, null);
    assert.equal(await storage.exists(key1v1), true);
    assert.equal(await storage.exists(key1v2), true);

    // Simulate storage failure on first deletion attempt
    storage.failNextDelete = true;
    const partialResult = await store.deleteDocument({
      userId: userA,
      documentId: doc1Upload.document.id,
      storageService: storage,
    });
    assert.ok(partialResult);
    assert.equal(partialResult.deleted, true);
    assert.equal(partialResult.storageObjectsPendingCleanup, true);
    assert.equal(partialResult.status, 'FAILED');
    assert.equal(partialResult.attempts, 1);

    // Chunks are immediately not retrievable
    const retrievalAfterPartial = await retrieval.retrieve({
      userId: userA,
      queryEmbedding: makeBasisVector(0, dimensions),
      minSimilarity: 0,
    });
    assert.equal(
      retrievalAfterPartial.chunks.some((c) => c.documentId === doc1Upload.document.id),
      false,
    );

    // Retry deletion succeeds and cleans up remaining storage objects
    const retryResult = await store.deleteDocument({
      userId: userA,
      documentId: doc1Upload.document.id,
      storageService: storage,
    });
    assert.ok(retryResult);
    assert.equal(retryResult.storageObjectsPendingCleanup, false);
    assert.equal(retryResult.status, 'COMPLETED');
    assert.equal(await storage.exists(key1v1), false);
    assert.equal(await storage.exists(key1v2), false);
    assert.equal(await storage.exists(key2v1), true);

    // Verify DB records for Doc 1 are completely cleaned up
    const remainingDocs = await db
      .select()
      .from(documents)
      .where(eq(documents.id, doc1Upload.document.id));
    assert.equal(remainingDocs.length, 0);

    const remainingVersions = await db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.documentId, doc1Upload.document.id));
    assert.equal(remainingVersions.length, 0);

    const remainingJobs = await db
      .select()
      .from(processingJobs)
      .where(inArray(processingJobs.documentVersionId, [doc1Upload.version.id, doc1V2.version.id]));
    assert.equal(remainingJobs.length, 0);

    // Verify conversation & message/citation policy
    const updatedConv = await convStore.getConversationMessages({
      userId: userA,
      conversationId: conv.id,
    });
    assert.ok(updatedConv);
    assert.equal(updatedConv.conversation.selectedDocumentId, null);
    assert.equal(updatedConv.conversation.selectedVersionId, null);

    // Turn 1 assistant message (exclusive to Doc 1) was deleted; user messages + Turn 2 assistant message preserved
    assert.equal(updatedConv.messages.length, 3);
    assert.equal(updatedConv.messages[0]!.role, 'USER');
    assert.equal(updatedConv.messages[1]!.role, 'USER');
    assert.equal(updatedConv.messages[2]!.role, 'ASSISTANT');
    assert.equal(updatedConv.messages[2]!.content, 'Answer combining doc 1 and doc 2');
    assert.equal(updatedConv.messages[2]!.citations.length, 1);
    assert.equal(updatedConv.messages[2]!.citations[0]!.documentId, doc2Upload.document.id);

    // Repeated deletion is idempotent
    const repeatResult = await store.deleteDocument({
      userId: userA,
      documentId: doc1Upload.document.id,
      storageService: storage,
    });
    assert.ok(repeatResult);
    assert.equal(repeatResult.status, 'COMPLETED');
    assert.equal(repeatResult.storageObjectsPendingCleanup, false);

    // Check deletion status lookup
    const statusLookup = await store.getDocumentDeletionStatus({
      userId: userA,
      documentId: doc1Upload.document.id,
    });
    assert.ok(statusLookup);
    assert.equal(statusLookup.status, 'COMPLETED');

    // Clean up unused imports check (ensure sql/and/messages/messageSources/conversations are valid)
    const [msgSrcCount] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(messageSources)
      .where(and(eq(messageSources.userId, userA)));
    assert.equal(msgSrcCount?.total, 1);
    const convCount = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(conversations)
      .where(eq(conversations.id, conv.id));
    assert.equal(convCount[0]?.total, 1);
    const msgCount = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(messages)
      .where(eq(messages.conversationId, conv.id));
    assert.equal(msgCount[0]?.total, 3);
  });
});
