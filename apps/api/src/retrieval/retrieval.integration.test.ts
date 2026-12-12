import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import {
  createDb,
  createDbPool,
  documentChunks,
  documents,
  documentVersions,
  runMigrations,
  users,
  type Database,
} from '@virallens/db';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import {
  InvalidRetrievalScopeError,
  PostgresRetrievalService,
  RetrievalScopeNotFoundError,
  RetrievalVersionNotReadyError,
} from './index.js';

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim());

/**
 * Builds a deterministic unit-norm vector with mass concentrated in specific basis dimensions
 * so cosine similarity between test fixtures is exact and predictable.
 */
function makeBasisVector(weights: Record<number, number>, dimensions: number): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  for (const [indexStr, weight] of Object.entries(weights)) {
    const idx = Number(indexStr);
    if (idx >= 0 && idx < dimensions) {
      vec[idx] = weight;
    }
  }
  const norm = Math.sqrt(vec.reduce((sum, val) => sum + val * val, 0));
  if (norm === 0) {
    vec[0] = 1;
    return vec;
  }
  return vec.map((val) => val / norm);
}

describe('version-aware vector retrieval integration', { skip: !hasDatabase }, () => {
  let pool: Pool;
  let db: Database;
  let dimensions = 1536;
  let retrieval: PostgresRetrievalService;
  const createdUserIds: string[] = [];

  let userAId: string;
  let userBId: string;
  let docA1Id: string;
  let docA1V1Id: string;
  let docA1V2Id: string;
  let docA1V3FailedId: string;
  let docA2Id: string;
  let docA2V1ProcessingId: string;
  let docB1Id: string;
  let docB1V1Id: string;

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

    retrieval = new PostgresRetrievalService(() => db, {
      embeddingDimensions: dimensions,
      defaultTopK: 8,
      defaultMinSimilarity: 0.25,
    });

    const suffix = crypto.randomUUID().slice(0, 8);
    const [userA] = await db
      .insert(users)
      .values({
        name: 'Retrieval User A',
        email: `retrieval-a-${suffix}@example.com`,
        passwordHash: 'hashed-password',
      })
      .returning({ id: users.id });
    const [userB] = await db
      .insert(users)
      .values({
        name: 'Retrieval User B',
        email: `retrieval-b-${suffix}@example.com`,
        passwordHash: 'hashed-password',
      })
      .returning({ id: users.id });

    assert.ok(userA && userB);
    userAId = userA.id;
    userBId = userB.id;
    createdUserIds.push(userAId, userBId);

    // User A, Doc 1: v1 (historical COMPLETED), v2 (current COMPLETED), v3 (newer FAILED)
    const [docA1] = await db
      .insert(documents)
      .values({ userId: userAId, title: 'Quarterly Revenue Report' })
      .returning({ id: documents.id });
    assert.ok(docA1);
    docA1Id = docA1.id;

    const [v1] = await db
      .insert(documentVersions)
      .values({
        documentId: docA1Id,
        userId: userAId,
        versionNumber: 1,
        originalFilename: 'q1-report-v1.pdf',
        storageKey: `test/${crypto.randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: 1024,
        pageCount: 4,
        status: 'COMPLETED',
        processedAt: new Date(),
      })
      .returning({ id: documentVersions.id });

    const [v2] = await db
      .insert(documentVersions)
      .values({
        documentId: docA1Id,
        userId: userAId,
        versionNumber: 2,
        originalFilename: 'q1-report-v2.pdf',
        storageKey: `test/${crypto.randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: 2048,
        pageCount: 6,
        status: 'COMPLETED',
        processedAt: new Date(),
      })
      .returning({ id: documentVersions.id });

    const [v3Failed] = await db
      .insert(documentVersions)
      .values({
        documentId: docA1Id,
        userId: userAId,
        versionNumber: 3,
        originalFilename: 'q1-report-v3-bad.pdf',
        storageKey: `test/${crypto.randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: 512,
        status: 'FAILED',
        errorMessage: 'Corrupt PDF',
        processedAt: new Date(),
      })
      .returning({ id: documentVersions.id });

    assert.ok(v1 && v2 && v3Failed);
    docA1V1Id = v1.id;
    docA1V2Id = v2.id;
    docA1V3FailedId = v3Failed.id;

    // Promote v2 as currentVersionId; v3 failed so v2 remains current
    await db
      .update(documents)
      .set({ currentVersionId: docA1V2Id })
      .where(eq(documents.id, docA1Id));

    // User A, Doc 2: only v1 in PROCESSING (currentVersionId is null)
    const [docA2] = await db
      .insert(documents)
      .values({ userId: userAId, title: 'Pending Onboarding Guide' })
      .returning({ id: documents.id });
    assert.ok(docA2);
    docA2Id = docA2.id;

    const [docA2V1] = await db
      .insert(documentVersions)
      .values({
        documentId: docA2Id,
        userId: userAId,
        versionNumber: 1,
        originalFilename: 'onboarding.pdf',
        storageKey: `test/${crypto.randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: 1024,
        status: 'PROCESSING',
      })
      .returning({ id: documentVersions.id });
    assert.ok(docA2V1);
    docA2V1ProcessingId = docA2V1.id;

    // User B, Doc 1: COMPLETED current version with identical topic vector
    const [docB1] = await db
      .insert(documents)
      .values({ userId: userBId, title: 'User B Confidential Plan' })
      .returning({ id: documents.id });
    assert.ok(docB1);
    docB1Id = docB1.id;

    const [docB1V1] = await db
      .insert(documentVersions)
      .values({
        documentId: docB1Id,
        userId: userBId,
        versionNumber: 1,
        originalFilename: 'secret-b.pdf',
        storageKey: `test/${crypto.randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: 1024,
        pageCount: 2,
        status: 'COMPLETED',
        processedAt: new Date(),
      })
      .returning({ id: documentVersions.id });
    assert.ok(docB1V1);
    docB1V1Id = docB1V1.id;

    await db
      .update(documents)
      .set({ currentVersionId: docB1V1Id })
      .where(eq(documents.id, docB1Id));

    // Insert chunks across versions and users
    await db.insert(documentChunks).values([
      {
        documentId: docA1Id,
        documentVersionId: docA1V1Id,
        userId: userAId,
        chunkIndex: 0,
        content: 'Historical v1 revenue was $1.2M.',
        pageStart: 2,
        pageEnd: 2,
        tokenCount: 8,
        embedding: makeBasisVector({ 0: 1 }, dimensions),
        metadata: { section: 'v1-summary' },
      },
      {
        documentId: docA1Id,
        documentVersionId: docA1V2Id,
        userId: userAId,
        chunkIndex: 0,
        content: 'Current v2 revenue grew to $2.4M.',
        pageStart: 3,
        pageEnd: 4,
        tokenCount: 9,
        embedding: makeBasisVector({ 0: 0.9, 1: 0.1 }, dimensions),
        metadata: { section: 'v2-summary' },
      },
      {
        documentId: docA1Id,
        documentVersionId: docA1V3FailedId,
        userId: userAId,
        chunkIndex: 0,
        content: 'Failed v3 partial text that must never be retrieved.',
        pageStart: 1,
        pageEnd: 1,
        tokenCount: 10,
        embedding: makeBasisVector({ 0: 1 }, dimensions),
        metadata: {},
      },
      {
        documentId: docA2Id,
        documentVersionId: docA2V1ProcessingId,
        userId: userAId,
        chunkIndex: 0,
        content: 'Processing docA2 chunk that must never be retrieved.',
        pageStart: 1,
        pageEnd: 1,
        tokenCount: 9,
        embedding: makeBasisVector({ 0: 1 }, dimensions),
        metadata: {},
      },
      {
        documentId: docB1Id,
        documentVersionId: docB1V1Id,
        userId: userBId,
        chunkIndex: 0,
        content: 'User B secret revenue target is $9.9M.',
        pageStart: 1,
        pageEnd: 1,
        tokenCount: 9,
        embedding: makeBasisVector({ 0: 1 }, dimensions),
        metadata: {},
      },
    ]);
  });

  after(async () => {
    if (db && createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    if (pool) {
      await pool.end();
    }
  });

  it('ALL_LATEST returns only current completed version chunks and excludes old, failed, processing, and cross-user chunks', async () => {
    const result = await retrieval.retrieve({
      userId: userAId,
      queryEmbedding: makeBasisVector({ 0: 1 }, dimensions),
      searchMode: 'exact',
    });

    assert.equal(result.scope.mode, 'ALL_LATEST');
    assert.equal(result.insufficientEvidence, false);
    assert.equal(result.chunks.length, 1);

    const chunk = result.chunks[0];
    assert.ok(chunk);
    assert.equal(chunk.documentId, docA1Id);
    assert.equal(chunk.documentTitle, 'Quarterly Revenue Report');
    assert.equal(chunk.documentVersionId, docA1V2Id);
    assert.equal(chunk.versionNumber, 2);
    assert.equal(chunk.content, 'Current v2 revenue grew to $2.4M.');
    assert.equal(chunk.pageStart, 3);
    assert.equal(chunk.pageEnd, 4);
    assert.equal(chunk.tokenCount, 9);
    assert.deepEqual(chunk.metadata, { section: 'v2-summary' });
    assert.ok(chunk.similarityScore > 0.9);
  });

  it('DOCUMENT_LATEST returns only the selected document current completed version', async () => {
    const result = await retrieval.retrieve({
      userId: userAId,
      documentId: docA1Id,
      queryEmbedding: makeBasisVector({ 0: 1 }, dimensions),
      searchMode: 'exact',
    });

    assert.equal(result.scope.mode, 'DOCUMENT_LATEST');
    assert.equal(result.chunks.length, 1);
    assert.equal(result.chunks[0]?.documentVersionId, docA1V2Id);
    assert.equal(result.chunks[0]?.versionNumber, 2);
  });

  it('DOCUMENT_VERSION retrieves an explicit historical completed version', async () => {
    const result = await retrieval.retrieve({
      userId: userAId,
      documentId: docA1Id,
      versionId: docA1V1Id,
      queryEmbedding: makeBasisVector({ 0: 1 }, dimensions),
      searchMode: 'exact',
    });

    assert.equal(result.scope.mode, 'DOCUMENT_VERSION');
    assert.equal(result.chunks.length, 1);
    assert.equal(result.chunks[0]?.documentVersionId, docA1V1Id);
    assert.equal(result.chunks[0]?.versionNumber, 1);
    assert.equal(result.chunks[0]?.content, 'Historical v1 revenue was $1.2M.');
  });

  it('rejects versionId without documentId before vector search', async () => {
    await assert.rejects(
      () =>
        retrieval.retrieve({
          userId: userAId,
          versionId: docA1V1Id,
          queryEmbedding: makeBasisVector({ 0: 1 }, dimensions),
        }),
      InvalidRetrievalScopeError,
    );
  });

  it('rejects explicit FAILED or PROCESSING versions and unready DOCUMENT_LATEST before vector search', async () => {
    await assert.rejects(
      () =>
        retrieval.retrieve({
          userId: userAId,
          documentId: docA1Id,
          versionId: docA1V3FailedId,
          queryEmbedding: makeBasisVector({ 0: 1 }, dimensions),
        }),
      RetrievalVersionNotReadyError,
    );

    await assert.rejects(
      () =>
        retrieval.retrieve({
          userId: userAId,
          documentId: docA2Id,
          queryEmbedding: makeBasisVector({ 0: 1 }, dimensions),
        }),
      RetrievalVersionNotReadyError,
    );
  });

  it('enforces cross-user isolation on both ALL_LATEST and explicit document/version selection', async () => {
    const userBResult = await retrieval.retrieve({
      userId: userBId,
      queryEmbedding: makeBasisVector({ 0: 1 }, dimensions),
      searchMode: 'exact',
    });
    assert.equal(userBResult.chunks.length, 1);
    assert.equal(userBResult.chunks[0]?.documentId, docB1Id);

    await assert.rejects(
      () =>
        retrieval.retrieve({
          userId: userAId,
          documentId: docB1Id,
          queryEmbedding: makeBasisVector({ 0: 1 }, dimensions),
        }),
      RetrievalScopeNotFoundError,
    );

    await assert.rejects(
      () =>
        retrieval.retrieve({
          userId: userAId,
          documentId: docB1Id,
          versionId: docB1V1Id,
          queryEmbedding: makeBasisVector({ 0: 1 }, dimensions),
        }),
      RetrievalScopeNotFoundError,
    );
  });

  it('filters out low-relevance chunks below minSimilarity and reports insufficientEvidence', async () => {
    const result = await retrieval.retrieve({
      userId: userAId,
      queryEmbedding: makeBasisVector({ 2: 1 }, dimensions),
      minSimilarity: 0.5,
      searchMode: 'exact',
    });

    assert.equal(result.candidateCount, 1);
    assert.equal(result.chunks.length, 0);
    assert.equal(result.insufficientEvidence, true);
  });

  it('HNSW filtered search smoke test returns accurate top-K chunks on a realistic multi-chunk fixture', async () => {
    const [smokeDoc] = await db
      .insert(documents)
      .values({ userId: userAId, title: 'Architecture Handbook' })
      .returning({ id: documents.id });
    assert.ok(smokeDoc);

    const [smokeVersion] = await db
      .insert(documentVersions)
      .values({
        documentId: smokeDoc.id,
        userId: userAId,
        versionNumber: 1,
        originalFilename: 'handbook.pdf',
        storageKey: `test/${crypto.randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: 8192,
        pageCount: 25,
        status: 'COMPLETED',
        processedAt: new Date(),
      })
      .returning({ id: documentVersions.id });
    assert.ok(smokeVersion);

    await db
      .update(documents)
      .set({ currentVersionId: smokeVersion.id })
      .where(eq(documents.id, smokeDoc.id));

    const smokeChunks = Array.from({ length: 60 }, (_, idx) => ({
      documentId: smokeDoc.id,
      documentVersionId: smokeVersion.id,
      userId: userAId,
      chunkIndex: idx,
      content: `Handbook section ${String(idx)} details.`,
      pageStart: Math.floor(idx / 3) + 1,
      pageEnd: Math.floor(idx / 3) + 1,
      tokenCount: 12,
      embedding:
        idx === 42
          ? makeBasisVector({ 2: 1 }, dimensions)
          : idx === 17
            ? makeBasisVector({ 2: 0.85, 3: 0.52 }, dimensions)
            : makeBasisVector({ 0: Math.cos(idx), 1: Math.sin(idx) }, dimensions),
      metadata: { section: `sec-${String(idx)}` },
    }));

    await db.insert(documentChunks).values(smokeChunks);

    const hnswResult = await retrieval.retrieve({
      userId: userAId,
      documentId: smokeDoc.id,
      queryEmbedding: makeBasisVector({ 2: 1 }, dimensions),
      topK: 3,
      minSimilarity: 0.5,
      searchMode: 'hnsw',
    });

    assert.equal(hnswResult.searchMode, 'hnsw');
    assert.equal(hnswResult.insufficientEvidence, false);
    assert.equal(hnswResult.chunks.length, 2);
    assert.equal(hnswResult.chunks[0]?.chunkIndex, 42);
    assert.equal(hnswResult.chunks[1]?.chunkIndex, 17);
    assert.ok((hnswResult.chunks[0]?.similarityScore ?? 0) > 0.99);
    assert.ok((hnswResult.chunks[1]?.similarityScore ?? 0) > 0.8);
  });
});
