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
import { InvalidRetrievalScopeError, PostgresRetrievalService } from '../retrieval/index.js';
import {
  ChatService,
  PostgresConversationStore,
  type ChatCompletionInput,
  type ChatModelProvider,
  type QueryEmbeddingProvider,
} from './index.js';

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim());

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

describe('Postgres grounded chat integration', { skip: !hasDatabase }, () => {
  let pool: Pool;
  let db: Database;
  let dimensions = 1536;
  const createdUserIds: string[] = [];

  let userAId: string;
  let userBId: string;
  let docAId: string;
  let docAV1Id: string;
  let docAV2Id: string;
  let chunkV1Id: string;
  let chunkV2Id: string;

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

    userAId = crypto.randomUUID();
    userBId = crypto.randomUUID();
    createdUserIds.push(userAId, userBId);

    await db.insert(users).values([
      {
        id: userAId,
        name: 'Chat Integration A',
        email: `chat-int-a-${userAId}@example.com`,
        passwordHash: 'hash',
      },
      {
        id: userBId,
        name: 'Chat Integration B',
        email: `chat-int-b-${userBId}@example.com`,
        passwordHash: 'hash',
      },
    ]);

    docAId = crypto.randomUUID();
    docAV1Id = crypto.randomUUID();
    docAV2Id = crypto.randomUUID();

    await db.insert(documents).values({
      id: docAId,
      userId: userAId,
      title: 'Product Spec',
    });

    await db.insert(documentVersions).values([
      {
        id: docAV1Id,
        documentId: docAId,
        userId: userAId,
        versionNumber: 1,
        originalFilename: 'spec-v1.pdf',
        storageKey: `test/${docAV1Id}`,
        mimeType: 'application/pdf',
        fileSizeBytes: 100,
        status: 'COMPLETED',
        processedAt: new Date(),
      },
      {
        id: docAV2Id,
        documentId: docAId,
        userId: userAId,
        versionNumber: 2,
        originalFilename: 'spec-v2.pdf',
        storageKey: `test/${docAV2Id}`,
        mimeType: 'application/pdf',
        fileSizeBytes: 200,
        status: 'COMPLETED',
        processedAt: new Date(),
      },
    ]);

    await db.update(documents).set({ currentVersionId: docAV2Id }).where(eq(documents.id, docAId));

    chunkV1Id = crypto.randomUUID();
    chunkV2Id = crypto.randomUUID();

    await db.insert(documentChunks).values([
      {
        id: chunkV1Id,
        documentId: docAId,
        documentVersionId: docAV1Id,
        userId: userAId,
        chunkIndex: 0,
        content: 'Version 1 SLA target is 99.5% uptime.',
        pageStart: 1,
        pageEnd: 1,
        tokenCount: 8,
        embedding: makeBasisVector({ 0: 1 }, dimensions),
      },
      {
        id: chunkV2Id,
        documentId: docAId,
        documentVersionId: docAV2Id,
        userId: userAId,
        chunkIndex: 0,
        content: 'Version 2 SLA target is 99.95% uptime.',
        pageStart: 2,
        pageEnd: 2,
        tokenCount: 8,
        embedding: makeBasisVector({ 0: 1 }, dimensions),
      },
    ]);
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await pool.end();
  });

  it('persists messages and message_sources across all four scope rules', async () => {
    const conversationStore = new PostgresConversationStore(() => db);
    const retrievalService = new PostgresRetrievalService(() => db, {
      embeddingDimensions: dimensions,
      defaultSearchMode: 'exact',
    });

    const queryEmbeddingProvider: QueryEmbeddingProvider = {
      model: 'test-embed',
      dimensions,
      async embedQuery(text: string) {
        if (text.includes('unrelated')) {
          return makeBasisVector({ 5: 1 }, dimensions);
        }
        return makeBasisVector({ 0: 1 }, dimensions);
      },
    };

    const chatModelProvider: ChatModelProvider = {
      model: 'test-chat',
      async complete(input: ChatCompletionInput) {
        const match = /chunk_id="([^"]+)"/.exec(input.userPrompt);
        const citedId = match?.[1] ?? '';
        return {
          rawText: JSON.stringify({
            answer: citedId === chunkV1Id ? 'SLA is 99.5%.' : 'SLA is 99.95%.',
            insufficientEvidence: false,
            sourceChunkIds: [citedId],
          }),
        };
      },
    };

    const chatService = new ChatService({
      conversationStore,
      retrievalService,
      queryEmbeddingProvider,
      chatModelProvider,
      getDb: () => db,
      config: { embeddingDimensions: dimensions },
    });

    // 1. ALL_LATEST
    const conv = await chatService.createConversation({ userId: userAId, title: 'SLA Chat' });
    const allLatest = await chatService.sendMessage({
      userId: userAId,
      conversationId: conv.id,
      content: 'What is the SLA?',
    });
    assert.equal(allLatest.insufficientEvidence, false);
    assert.equal(allLatest.assistantMessage.citations[0]!.chunkId, chunkV2Id);
    assert.equal(allLatest.assistantMessage.citations[0]!.versionNumber, 2);

    // 2. DOCUMENT_LATEST
    const docLatest = await chatService.sendMessage({
      userId: userAId,
      conversationId: conv.id,
      content: 'Confirm SLA for document',
      documentId: docAId,
    });
    assert.equal(docLatest.assistantMessage.citations[0]!.chunkId, chunkV2Id);

    // 3. DOCUMENT_VERSION (explicit v1)
    const docV1 = await chatService.sendMessage({
      userId: userAId,
      conversationId: conv.id,
      content: 'What was v1 SLA?',
      documentId: docAId,
      versionId: docAV1Id,
    });
    assert.equal(docV1.assistantMessage.citations[0]!.chunkId, chunkV1Id);
    assert.equal(docV1.assistantMessage.citations[0]!.versionNumber, 1);

    // 4. Version without document is invalid
    await assert.rejects(
      () =>
        chatService.sendMessage({
          userId: userAId,
          conversationId: conv.id,
          content: 'Invalid scope',
          versionId: docAV1Id,
        }),
      (err: unknown) => err instanceof InvalidRetrievalScopeError,
    );

    // No evidence -> no answer
    const noEvidence = await chatService.sendMessage({
      userId: userAId,
      conversationId: conv.id,
      content: 'An unrelated question',
    });
    assert.equal(noEvidence.insufficientEvidence, true);
    assert.equal(noEvidence.assistantMessage.citations.length, 0);

    // History persisted and user-scoped
    const historyA = await chatService.getConversationMessages({
      userId: userAId,
      conversationId: conv.id,
    });
    assert.ok(historyA);
    assert.equal(historyA.messages.length, 8);

    const historyB = await chatService.getConversationMessages({
      userId: userBId,
      conversationId: conv.id,
    });
    assert.equal(historyB, null);
  });
});
