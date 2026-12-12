import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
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
import { eq, inArray, sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { createApp } from './app.js';
import { PostgresAuthStore } from './auth/store.js';
import {
  PostgresConversationStore,
  type ChatModelProvider,
  type QueryEmbeddingProvider,
} from './chat/index.js';
import { PostgresDocumentStore } from './documents/store.js';
import { PostgresRetrievalService } from './retrieval/index.js';

const hasDatabase = Boolean(process.env.DATABASE_URL?.trim());
let embeddingDims = Number(process.env.EMBEDDING_DIMENSIONS ?? 1536);

function makeUnitVector(axis: number, dimensions = embeddingDims): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  vec[axis] = 1;
  return vec;
}

class E2EStorageService implements StorageService {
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
      throw new Error('Simulated transient S3 deletion outage');
    }
    this.objects.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async checkHealth(): Promise<StorageHealthCheckResult> {
    return { ok: true, bucket: 'e2e-bucket' };
  }
}

function extractCookies(setCookieHeaders: string[]): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const header of setCookieHeaders) {
    const firstPart = header.split(';')[0] ?? '';
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      cookies[firstPart.slice(0, eqIdx).trim()] = firstPart.slice(eqIdx + 1).trim();
    }
  }
  return cookies;
}

async function signupAndAuth(baseUrl: string, email: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
    body: JSON.stringify({ email, password: 'StrongPassword123!' }),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { user: { id: string; email: string } };
  const cookies = extractCookies(res.headers.getSetCookie());
  const cookieHeader = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  return {
    userId: body.user.id,
    cookieHeader,
    csrfToken: cookies.virallens_csrf ?? '',
  };
}

function makePdfForm(title: string | null, filename = 'report.pdf'): FormData {
  const form = new FormData();
  if (title !== null) {
    form.append('title', title);
  }
  form.append(
    'file',
    new Blob([Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF')], {
      type: 'application/pdf',
    }),
    filename,
  );
  return form;
}

async function completeVersionProcessing(
  db: Database,
  input: {
    userId: string;
    documentId: string;
    versionId: string;
    content: string;
    pageStart: number;
    embeddingAxis: number;
  },
): Promise<string> {
  const chunkId = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(documentChunks).values({
      id: chunkId,
      documentId: input.documentId,
      documentVersionId: input.versionId,
      userId: input.userId,
      chunkIndex: 0,
      content: input.content,
      pageStart: input.pageStart,
      pageEnd: input.pageStart,
      tokenCount: 16,
      embedding: makeUnitVector(input.embeddingAxis),
      metadata: { heading: 'Summary' },
    });

    await tx
      .update(documentVersions)
      .set({ status: 'COMPLETED', pageCount: input.pageStart, processedAt: new Date() })
      .where(eq(documentVersions.id, input.versionId));

    await tx
      .update(processingJobs)
      .set({ status: 'COMPLETED', completedAt: new Date() })
      .where(eq(processingJobs.documentVersionId, input.versionId));

    await tx
      .update(documents)
      .set({ currentVersionId: input.versionId, updatedAt: new Date() })
      .where(eq(documents.id, input.documentId));
  });
  return chunkId;
}

async function failVersionProcessing(
  db: Database,
  input: { versionId: string; errorMessage: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(documentVersions)
      .set({ status: 'FAILED', errorMessage: input.errorMessage, processedAt: new Date() })
      .where(eq(documentVersions.id, input.versionId));

    await tx
      .update(processingJobs)
      .set({ status: 'FAILED', errorMessage: input.errorMessage, completedAt: new Date() })
      .where(eq(processingJobs.documentVersionId, input.versionId));
  });
}

describe('Full-stack API + PostgreSQL E2E flows', { skip: !hasDatabase }, () => {
  let pool: Pool;
  let db: Database;
  const createdUserIds: string[] = [];

  before(async () => {
    pool = createDbPool();
    await runMigrations(pool);
    db = createDb(pool);

    const dimResult = await db.execute<{ type_name: string }>(sql`
      SELECT format_type(a.atttypid, a.atttypmod) AS type_name
      FROM pg_attribute a
      WHERE a.attrelid = 'document_chunks'::regclass
        AND a.attname = 'embedding'
        AND NOT a.attisdropped
    `);
    const dimMatch = /^vector\((\d+)\)$/.exec(dimResult.rows[0]?.type_name ?? '');
    if (dimMatch?.[1]) {
      embeddingDims = Number(dimMatch[1]);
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

  it('enforces two-user isolation and covers upload -> process -> version lifecycle -> chat/citation -> partial delete retry', async () => {
    const storageService = new E2EStorageService();
    const documentStore = new PostgresDocumentStore(() => db);
    const retrievalService = new PostgresRetrievalService(() => db, {
      embeddingDimensions: embeddingDims,
    });
    const conversationStore = new PostgresConversationStore(() => db, 280);

    const queryEmbeddingProvider: QueryEmbeddingProvider = {
      model: 'e2e-embed',
      dimensions: embeddingDims,
      async embedQuery() {
        return makeUnitVector(0);
      },
    };

    const chatModelProvider: ChatModelProvider = {
      model: 'e2e-chat',
      async complete(input) {
        const match = /chunk_id="([^"]+)"/.exec(input.userPrompt);
        const chunkId = match?.[1];
        if (!chunkId) {
          return {
            rawText: JSON.stringify({
              answer: 'No supporting evidence found.',
              insufficientEvidence: true,
              sourceChunkIds: [],
            }),
          };
        }
        return {
          rawText: JSON.stringify({
            answer: `Grounded answer citing chunk ${chunkId}.`,
            insufficientEvidence: false,
            sourceChunkIds: [chunkId],
          }),
        };
      },
    };

    const app = createApp({
      authStore: new PostgresAuthStore(() => db),
      documentStore,
      storageService,
      conversationStore,
      retrievalService,
      queryEmbeddingProvider,
      chatModelProvider,
    });

    const server = app.listen(0);
    try {
      const address = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${String(address.port)}`;

      const userA = await signupAndAuth(baseUrl, `e2e-a-${crypto.randomUUID()}@example.com`);
      const userB = await signupAndAuth(baseUrl, `e2e-b-${crypto.randomUUID()}@example.com`);
      createdUserIds.push(userA.userId, userB.userId);

      // 1. User A uploads v1
      const uploadV1 = await fetch(`${baseUrl}/api/documents`, {
        method: 'POST',
        headers: {
          Cookie: userA.cookieHeader,
          'X-CSRF-Token': userA.csrfToken,
          Origin: 'http://localhost:3000',
        },
        body: makePdfForm('Quarterly Report', 'q1.pdf'),
      });
      assert.equal(uploadV1.status, 201);
      const v1Body = (await uploadV1.json()) as {
        document: { id: string };
        version: { id: string; storageKey?: string };
      };
      const docId = v1Body.document.id;
      const v1Id = v1Body.version.id;

      const v1ChunkId = await completeVersionProcessing(db, {
        userId: userA.userId,
        documentId: docId,
        versionId: v1Id,
        content: 'Version 1 revenue was $10M in Q1.',
        pageStart: 2,
        embeddingAxis: 0,
      });

      // 2. Two-user isolation: User B cannot list, read, download, chat with, or delete User A's doc
      const bList = await fetch(`${baseUrl}/api/documents`, {
        headers: { Cookie: userB.cookieHeader },
      });
      assert.equal(bList.status, 200);
      const bListBody = (await bList.json()) as { items: Array<{ id: string }> };
      assert.equal(
        bListBody.items.some((d) => d.id === docId),
        false,
      );

      const bDoc = await fetch(`${baseUrl}/api/documents/${docId}`, {
        headers: { Cookie: userB.cookieHeader },
      });
      assert.equal(bDoc.status, 404);

      const bSource = await fetch(`${baseUrl}/api/versions/${v1Id}/source`, {
        headers: { Cookie: userB.cookieHeader },
      });
      assert.equal(bSource.status, 404);

      const bFile = await fetch(`${baseUrl}/api/versions/${v1Id}/file`, {
        headers: { Cookie: userB.cookieHeader },
      });
      assert.equal(bFile.status, 404);

      const bConvo = await fetch(`${baseUrl}/api/conversations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: userB.cookieHeader,
          'X-CSRF-Token': userB.csrfToken,
          Origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ documentId: docId }),
      });
      assert.equal(bConvo.status, 404);

      const bDelete = await fetch(`${baseUrl}/api/documents/${docId}`, {
        method: 'DELETE',
        headers: {
          Cookie: userB.cookieHeader,
          'X-CSRF-Token': userB.csrfToken,
          Origin: 'http://localhost:3000',
        },
      });
      assert.equal(bDelete.status, 404);

      // 3. Successful newer version (v2) becomes default
      const uploadV2 = await fetch(`${baseUrl}/api/documents/${docId}/versions`, {
        method: 'POST',
        headers: {
          Cookie: userA.cookieHeader,
          'X-CSRF-Token': userA.csrfToken,
          Origin: 'http://localhost:3000',
        },
        body: makePdfForm(null, 'q2.pdf'),
      });
      assert.equal(uploadV2.status, 201);
      const v2Body = (await uploadV2.json()) as { version: { id: string } };
      const v2Id = v2Body.version.id;

      const v2ChunkId = await completeVersionProcessing(db, {
        userId: userA.userId,
        documentId: docId,
        versionId: v2Id,
        content: 'Version 2 revenue grew to $14M in Q2.',
        pageStart: 3,
        embeddingAxis: 0,
      });

      // 4. Failed newer version (v3) leaves v2 as current
      const uploadV3 = await fetch(`${baseUrl}/api/documents/${docId}/versions`, {
        method: 'POST',
        headers: {
          Cookie: userA.cookieHeader,
          'X-CSRF-Token': userA.csrfToken,
          Origin: 'http://localhost:3000',
        },
        body: makePdfForm(null, 'corrupt-v3.pdf'),
      });
      assert.equal(uploadV3.status, 201);
      const v3Body = (await uploadV3.json()) as { version: { id: string } };
      await failVersionProcessing(db, {
        versionId: v3Body.version.id,
        errorMessage: 'Corrupt PDF',
      });

      const docDetailRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
        headers: { Cookie: userA.cookieHeader },
      });
      assert.equal(docDetailRes.status, 200);
      const docDetail = (await docDetailRes.json()) as { currentVersionId: string };
      assert.equal(docDetail.currentVersionId, v2Id);

      // 5. Chat default scope retrieves v2 (not failed v3, not old v1) with page citation
      const convoRes = await fetch(`${baseUrl}/api/conversations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: userA.cookieHeader,
          'X-CSRF-Token': userA.csrfToken,
          Origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ title: 'E2E Chat', documentId: docId }),
      });
      assert.equal(convoRes.status, 201);
      const convo = (await convoRes.json()) as { id: string };

      const msgDefaultRes = await fetch(`${baseUrl}/api/conversations/${convo.id}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: userA.cookieHeader,
          'X-CSRF-Token': userA.csrfToken,
          Origin: 'http://localhost:3000',
        },
        body: JSON.stringify({ content: 'What is the latest revenue?' }),
      });
      assert.equal(msgDefaultRes.status, 200);
      const msgDefault = (await msgDefaultRes.json()) as {
        assistantMessage: {
          citations: Array<{ chunkId: string; documentVersionId: string; pageStart: number }>;
        };
      };
      assert.equal(msgDefault.assistantMessage.citations[0]?.chunkId, v2ChunkId);
      assert.equal(msgDefault.assistantMessage.citations[0]?.documentVersionId, v2Id);
      assert.equal(msgDefault.assistantMessage.citations[0]?.pageStart, 3);

      // 6. Explicit historical version v1 retrieves v1
      const msgV1Res = await fetch(`${baseUrl}/api/conversations/${convo.id}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: userA.cookieHeader,
          'X-CSRF-Token': userA.csrfToken,
          Origin: 'http://localhost:3000',
        },
        body: JSON.stringify({
          content: 'What was v1 revenue?',
          documentId: docId,
          versionId: v1Id,
        }),
      });
      assert.equal(msgV1Res.status, 200);
      const msgV1 = (await msgV1Res.json()) as {
        assistantMessage: {
          citations: Array<{ chunkId: string; documentVersionId: string; pageStart: number }>;
        };
      };
      assert.equal(msgV1.assistantMessage.citations[0]?.chunkId, v1ChunkId);
      assert.equal(msgV1.assistantMessage.citations[0]?.documentVersionId, v1Id);
      assert.equal(msgV1.assistantMessage.citations[0]?.pageStart, 2);

      // 7. Partial deletion retry: fail first storage delete -> 202, then retry succeeds
      assert.equal(storageService.objects.size, 3);
      storageService.failNextDelete = true;

      const deleteRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
        method: 'DELETE',
        headers: {
          Cookie: userA.cookieHeader,
          'X-CSRF-Token': userA.csrfToken,
          Origin: 'http://localhost:3000',
        },
      });
      assert.equal(deleteRes.status, 202);
      const deleteBody = (await deleteRes.json()) as { storageObjectsPendingCleanup: boolean };
      assert.equal(deleteBody.storageObjectsPendingCleanup, true);

      const retryDeleteRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
        method: 'DELETE',
        headers: {
          Cookie: userA.cookieHeader,
          'X-CSRF-Token': userA.csrfToken,
          Origin: 'http://localhost:3000',
        },
      });
      assert.equal(retryDeleteRes.status, 200);
      const retryDeleteBody = (await retryDeleteRes.json()) as {
        storageObjectsPendingCleanup: boolean;
        status: string;
      };
      assert.equal(retryDeleteBody.storageObjectsPendingCleanup, false);
      assert.equal(retryDeleteBody.status, 'COMPLETED');
      assert.equal(storageService.objects.size, 0);

      const statusRes = await fetch(`${baseUrl}/api/documents/${docId}/deletion-status`, {
        headers: { Cookie: userA.cookieHeader },
      });
      assert.equal(statusRes.status, 200);
      const statusBody = (await statusRes.json()) as { status: string };
      assert.equal(statusBody.status, 'COMPLETED');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
