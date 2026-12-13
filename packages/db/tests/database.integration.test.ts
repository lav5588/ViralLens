import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import type { Pool } from 'pg';
import {
  checkDbHealth,
  conversations,
  createDb,
  createDbPool,
  documentChunks,
  documents,
  documentVersions,
  getAppliedMigrations,
  messageSources,
  messages,
  parseDatabaseConfig,
  resetDatabase,
  seedDatabase,
  users,
  withUserContext,
} from '../src/index.js';

let pool: Pool;

async function assertRejectsPgError(fn: () => Promise<unknown>): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof Error);
    return true;
  });
}

describe('PostgreSQL + pgvector database foundation', () => {
  before(() => {
    pool = createDbPool(parseDatabaseConfig());
  });

  after(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    await resetDatabase(pool, { embeddingDimensions: 4 });
  });

  it('migrates a clean database from zero to latest with pgvector and all tables', async () => {
    const health = await checkDbHealth(pool);
    assert.equal(health.ok, true);

    const applied = await getAppliedMigrations(pool);
    assert.deepEqual(applied, [
      '0001_enable_pgvector.sql',
      '0002_initial_schema.sql',
      '0003_auth_sessions.sql',
      '0004_processing_job_leases.sql',
      '0005_document_deletion_outbox.sql',
      '0006_enable_row_level_security.sql',
      '0007_message_scoped_documents.sql',
    ]);

    const extResult = await pool.query<{ extname: string }>(
      `SELECT extname FROM pg_extension WHERE extname = 'vector'`,
    );
    assert.equal(extResult.rows[0]?.extname, 'vector');

    const tablesResult = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name`,
    );
    const tableNames = tablesResult.rows.map((r) => r.table_name);
    for (const expected of [
      'users',
      'sessions',
      'documents',
      'document_versions',
      'document_chunks',
      'processing_jobs',
      'document_deletion_jobs',
      'conversations',
      'messages',
      'message_sources',
      'schema_migrations',
    ]) {
      assert.ok(tableNames.includes(expected), `Missing table ${expected}`);
    }
  });

  it('enforces unique (document_id, version_number)', async () => {
    const db = createDb(pool);
    const [user] = await db
      .insert(users)
      .values({ email: 'u1@example.com', passwordHash: 'hash1' })
      .returning();
    assert.ok(user);

    const [doc] = await db
      .insert(documents)
      .values({ userId: user.id, title: 'Doc 1' })
      .returning();
    assert.ok(doc);

    await db.insert(documentVersions).values({
      documentId: doc.id,
      userId: user.id,
      versionNumber: 1,
      originalFilename: 'a.pdf',
      storageKey: 'key-a-1',
      mimeType: 'application/pdf',
      fileSizeBytes: 100,
      status: 'UPLOADED',
    });

    await assertRejectsPgError(() =>
      db.insert(documentVersions).values({
        documentId: doc.id,
        userId: user.id,
        versionNumber: 1,
        originalFilename: 'b.pdf',
        storageKey: 'key-a-2',
        mimeType: 'application/pdf',
        fileSizeBytes: 200,
        status: 'UPLOADED',
      }),
    );
  });

  it('rejects selecting a conversation version without a document', async () => {
    const db = createDb(pool);
    const [user] = await db
      .insert(users)
      .values({ email: 'u2@example.com', passwordHash: 'hash2' })
      .returning();
    assert.ok(user);

    const [doc] = await db
      .insert(documents)
      .values({ userId: user.id, title: 'Doc 2' })
      .returning();
    assert.ok(doc);

    const [version] = await db
      .insert(documentVersions)
      .values({
        documentId: doc.id,
        userId: user.id,
        versionNumber: 1,
        originalFilename: 'doc2.pdf',
        storageKey: 'key-doc2-1',
        mimeType: 'application/pdf',
        fileSizeBytes: 150,
        status: 'COMPLETED',
      })
      .returning();
    assert.ok(version);

    await assertRejectsPgError(() =>
      db.insert(conversations).values({
        userId: user.id,
        selectedDocumentId: null,
        selectedVersionId: version.id,
      }),
    );
  });

  it('enforces composite document/version ownership across documents, conversations, and citations', async () => {
    const db = createDb(pool);
    const [alice, bob] = await db
      .insert(users)
      .values([
        { email: 'alice@example.com', passwordHash: 'hash-a' },
        { email: 'bob@example.com', passwordHash: 'hash-b' },
      ])
      .returning();
    assert.ok(alice && bob);

    const [aliceDoc1, aliceDoc2] = await db
      .insert(documents)
      .values([
        { userId: alice.id, title: 'Alice Doc 1' },
        { userId: alice.id, title: 'Alice Doc 2' },
      ])
      .returning();
    assert.ok(aliceDoc1 && aliceDoc2);

    const [bobDoc] = await db
      .insert(documents)
      .values({ userId: bob.id, title: 'Bob Doc' })
      .returning();
    assert.ok(bobDoc);

    const [aliceV1] = await db
      .insert(documentVersions)
      .values({
        documentId: aliceDoc1.id,
        userId: alice.id,
        versionNumber: 1,
        originalFilename: 'alice1.pdf',
        storageKey: 'key-alice-1',
        mimeType: 'application/pdf',
        fileSizeBytes: 120,
        status: 'COMPLETED',
      })
      .returning();
    assert.ok(aliceV1);

    const [bobV1] = await db
      .insert(documentVersions)
      .values({
        documentId: bobDoc.id,
        userId: bob.id,
        versionNumber: 1,
        originalFilename: 'bob1.pdf',
        storageKey: 'key-bob-1',
        mimeType: 'application/pdf',
        fileSizeBytes: 120,
        status: 'COMPLETED',
      })
      .returning();
    assert.ok(bobV1);

    // Cannot set documents.current_version_id to another document's version.
    await assertRejectsPgError(() =>
      db
        .update(documents)
        .set({ currentVersionId: aliceV1.id })
        .where(eq(documents.id, aliceDoc2.id)),
    );

    // Cannot set documents.current_version_id to another user's version.
    await assertRejectsPgError(() =>
      db
        .update(documents)
        .set({ currentVersionId: bobV1.id })
        .where(eq(documents.id, aliceDoc1.id)),
    );

    // Cannot create a conversation pointing to another user's document.
    await assertRejectsPgError(() =>
      db.insert(conversations).values({
        userId: alice.id,
        selectedDocumentId: bobDoc.id,
      }),
    );

    // Cannot create a conversation mixing aliceDoc2 with aliceDoc1's version.
    await assertRejectsPgError(() =>
      db.insert(conversations).values({
        userId: alice.id,
        selectedDocumentId: aliceDoc2.id,
        selectedVersionId: aliceV1.id,
      }),
    );

    // Valid conversation and cross-user citation rejection.
    const [bobConvo] = await db
      .insert(conversations)
      .values({ userId: bob.id, selectedDocumentId: bobDoc.id, selectedVersionId: bobV1.id })
      .returning();
    assert.ok(bobConvo);

    const [bobMsg] = await db
      .insert(messages)
      .values({ conversationId: bobConvo.id, userId: bob.id, role: 'ASSISTANT', content: 'Hi' })
      .returning();
    assert.ok(bobMsg);

    const [aliceChunk] = await db
      .insert(documentChunks)
      .values({
        documentId: aliceDoc1.id,
        documentVersionId: aliceV1.id,
        userId: alice.id,
        chunkIndex: 0,
        content: 'Alice private text',
        embedding: [0.1, 0.2, 0.3, 0.4],
      })
      .returning();
    assert.ok(aliceChunk);

    await assertRejectsPgError(() =>
      db.insert(messageSources).values({
        messageId: bobMsg.id,
        chunkId: aliceChunk.id,
        userId: bob.id,
        sourceRank: 0,
      }),
    );
  });

  it('enforces chunk/version relationship and unique chunk_index per version', async () => {
    const db = createDb(pool);
    const [user] = await db
      .insert(users)
      .values({ email: 'u3@example.com', passwordHash: 'hash3' })
      .returning();
    assert.ok(user);

    const [docA, docB] = await db
      .insert(documents)
      .values([
        { userId: user.id, title: 'Doc A' },
        { userId: user.id, title: 'Doc B' },
      ])
      .returning();
    assert.ok(docA && docB);

    const [verA] = await db
      .insert(documentVersions)
      .values({
        documentId: docA.id,
        userId: user.id,
        versionNumber: 1,
        originalFilename: 'a.pdf',
        storageKey: 'key-chunk-a',
        mimeType: 'application/pdf',
        fileSizeBytes: 100,
        status: 'PROCESSING',
      })
      .returning();
    assert.ok(verA);

    // Mismatched documentId vs documentVersionId must fail.
    await assertRejectsPgError(() =>
      db.insert(documentChunks).values({
        documentId: docB.id,
        documentVersionId: verA.id,
        userId: user.id,
        chunkIndex: 0,
        content: 'Mismatch',
      }),
    );

    await db.insert(documentChunks).values({
      documentId: docA.id,
      documentVersionId: verA.id,
      userId: user.id,
      chunkIndex: 0,
      content: 'Chunk 0',
      embedding: [1, 0, 0, 0],
    });

    // Duplicate chunkIndex in same version must fail.
    await assertRejectsPgError(() =>
      db.insert(documentChunks).values({
        documentId: docA.id,
        documentVersionId: verA.id,
        userId: user.id,
        chunkIndex: 0,
        content: 'Duplicate Chunk 0',
      }),
    );
  });

  it('enforces PostgreSQL RLS tenant isolation via withUserContext', async () => {
    const db = createDb(pool);
    const [alice, bob] = await db
      .insert(users)
      .values([
        { email: 'rls-alice@example.com', passwordHash: 'hash-a' },
        { email: 'rls-bob@example.com', passwordHash: 'hash-b' },
      ])
      .returning();
    assert.ok(alice && bob);

    await db.insert(documents).values([
      { userId: alice.id, title: 'Alice RLS Doc' },
      { userId: bob.id, title: 'Bob RLS Doc' },
    ]);

    const aliceVisibleDocs = await withUserContext(db, alice.id, (tx) =>
      tx.select().from(documents),
    );
    assert.equal(aliceVisibleDocs.length, 1);
    assert.equal(aliceVisibleDocs[0]?.title, 'Alice RLS Doc');

    await assertRejectsPgError(() =>
      withUserContext(db, alice.id, (tx) =>
        tx.insert(documents).values({ userId: bob.id, title: 'Spoofed Bob Doc' }),
      ),
    );
  });

  it('seeds idempotently', async () => {
    const first = await seedDatabase(pool);
    assert.equal(first.seeded, true);

    const second = await seedDatabase(pool);
    assert.equal(second.seeded, false);
    assert.equal(second.userId, first.userId);
  });
});
