import { randomUUID } from 'node:crypto';
import {
  documentChunks,
  documents,
  documentVersions,
  processingJobs,
  withTransaction,
  type Database,
} from '@virallens/db';
import type {
  DocumentDetail,
  DocumentSummary,
  DocumentUploadResponse,
  DocumentVersion,
  ListDocumentsResponse,
  ListDocumentVersionsResponse,
  ProcessingJob,
  SourceChunk,
  VersionSourceResponse,
  VersionStatusResponse,
} from '@virallens/shared';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';

export class DocumentNotFoundError extends Error {
  constructor(message = 'Document not found') {
    super(message);
    this.name = 'DocumentNotFoundError';
  }
}

export interface CreateDocumentWithVersionInput {
  userId: string;
  title: string;
  originalFilename: string;
  storageKey: string;
  mimeType: string;
  fileSizeBytes: number;
  checksum: string;
}

export interface AddDocumentVersionInput {
  userId: string;
  documentId: string;
  originalFilename: string;
  storageKey: string;
  mimeType: string;
  fileSizeBytes: number;
  checksum: string;
}

export interface DocumentStore {
  documentExistsForUser(input: { userId: string; documentId: string }): Promise<boolean>;
  createDocumentWithInitialVersion(
    input: CreateDocumentWithVersionInput,
  ): Promise<DocumentUploadResponse>;
  addDocumentVersion(input: AddDocumentVersionInput): Promise<DocumentUploadResponse>;
  listDocuments(input: {
    userId: string;
    page: number;
    limit: number;
  }): Promise<ListDocumentsResponse>;
  getDocumentDetail(input: { userId: string; documentId: string }): Promise<DocumentDetail | null>;
  listDocumentVersions(input: {
    userId: string;
    documentId: string;
    page: number;
    limit: number;
  }): Promise<ListDocumentVersionsResponse | null>;
  getVersionStatus(input: {
    userId: string;
    versionId: string;
  }): Promise<VersionStatusResponse | null>;
  getVersionSource(input: {
    userId: string;
    versionId: string;
  }): Promise<VersionSourceResponse | null>;
  getVersionFileMeta(input: {
    userId: string;
    versionId: string;
  }): Promise<{ storageKey: string; mimeType: string; originalFilename: string } | null>;
}

function toDocumentVersion(row: typeof documentVersions.$inferSelect): DocumentVersion {
  return {
    id: row.id,
    documentId: row.documentId,
    versionNumber: row.versionNumber,
    originalFilename: row.originalFilename,
    mimeType: row.mimeType,
    fileSizeBytes: Number(row.fileSizeBytes),
    checksum: row.checksum,
    pageCount: row.pageCount,
    status: row.status,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    processedAt: row.processedAt ? row.processedAt.toISOString() : null,
  };
}

function toProcessingJob(
  row: Pick<
    typeof processingJobs.$inferSelect,
    | 'id'
    | 'documentVersionId'
    | 'status'
    | 'attempts'
    | 'errorMessage'
    | 'startedAt'
    | 'completedAt'
    | 'createdAt'
  >,
): ProcessingJob {
  return {
    id: row.id,
    documentVersionId: row.documentVersionId,
    status: row.status,
    attempts: row.attempts,
    errorMessage: row.errorMessage,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toDocumentSummary(
  row: typeof documents.$inferSelect,
  currentVersion: DocumentVersion | null,
): DocumentSummary {
  return {
    id: row.id,
    title: row.title,
    currentVersionId: row.currentVersionId,
    currentVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * PostgreSQL-backed store for documents, versions, and initial processing jobs.
 */
export class PostgresDocumentStore implements DocumentStore {
  private readonly resolveDb: () => Database;

  constructor(dbOrProvider: Database | (() => Database)) {
    this.resolveDb = typeof dbOrProvider === 'function' ? dbOrProvider : () => dbOrProvider;
  }

  private get db(): Database {
    return this.resolveDb();
  }

  async documentExistsForUser(input: { userId: string; documentId: string }): Promise<boolean> {
    const [row] = await this.db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, input.documentId), eq(documents.userId, input.userId)))
      .limit(1);

    return Boolean(row);
  }

  async createDocumentWithInitialVersion(
    input: CreateDocumentWithVersionInput,
  ): Promise<DocumentUploadResponse> {
    return withTransaction(this.db, async (tx) => {
      const [doc] = await tx
        .insert(documents)
        .values({
          userId: input.userId,
          title: input.title,
          currentVersionId: null,
        })
        .returning();

      if (!doc) {
        throw new Error('Failed to create document record');
      }

      const [versionRow] = await tx
        .insert(documentVersions)
        .values({
          documentId: doc.id,
          userId: input.userId,
          versionNumber: 1,
          originalFilename: input.originalFilename,
          storageKey: input.storageKey,
          mimeType: input.mimeType,
          fileSizeBytes: input.fileSizeBytes,
          checksum: input.checksum,
          status: 'UPLOADED',
        })
        .returning();

      if (!versionRow) {
        throw new Error('Failed to create initial document version');
      }

      const [jobRow] = await tx
        .insert(processingJobs)
        .values({
          documentVersionId: versionRow.id,
          userId: input.userId,
          status: 'PENDING',
          attempts: 0,
        })
        .returning();

      if (!jobRow) {
        throw new Error('Failed to create processing job');
      }

      return {
        document: toDocumentSummary(doc, null),
        version: toDocumentVersion(versionRow),
        job: toProcessingJob(jobRow),
      };
    });
  }

  async addDocumentVersion(input: AddDocumentVersionInput): Promise<DocumentUploadResponse> {
    return withTransaction(this.db, async (tx) => {
      // Lock the parent document row so concurrent uploads allocate sequential version numbers.
      const [doc] = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.id, input.documentId), eq(documents.userId, input.userId)))
        .for('update');

      if (!doc) {
        throw new DocumentNotFoundError();
      }

      const [maxRow] = await tx
        .select({
          maxVersion: sql<number>`COALESCE(MAX(${documentVersions.versionNumber}), 0)::int`,
        })
        .from(documentVersions)
        .where(
          and(eq(documentVersions.documentId, doc.id), eq(documentVersions.userId, input.userId)),
        );

      const nextVersionNumber = (maxRow?.maxVersion ?? 0) + 1;
      const now = new Date();

      const [updatedDoc] = await tx
        .update(documents)
        .set({ updatedAt: now })
        .where(and(eq(documents.id, doc.id), eq(documents.userId, input.userId)))
        .returning();

      const [versionRow] = await tx
        .insert(documentVersions)
        .values({
          documentId: doc.id,
          userId: input.userId,
          versionNumber: nextVersionNumber,
          originalFilename: input.originalFilename,
          storageKey: input.storageKey,
          mimeType: input.mimeType,
          fileSizeBytes: input.fileSizeBytes,
          checksum: input.checksum,
          status: 'UPLOADED',
        })
        .returning();

      if (!versionRow) {
        throw new Error('Failed to create document version');
      }

      const [jobRow] = await tx
        .insert(processingJobs)
        .values({
          documentVersionId: versionRow.id,
          userId: input.userId,
          status: 'PENDING',
          attempts: 0,
        })
        .returning();

      if (!jobRow) {
        throw new Error('Failed to create processing job');
      }

      let currentVersion: DocumentVersion | null = null;
      if (doc.currentVersionId) {
        const [currentRow] = await tx
          .select()
          .from(documentVersions)
          .where(
            and(
              eq(documentVersions.id, doc.currentVersionId),
              eq(documentVersions.userId, input.userId),
            ),
          )
          .limit(1);
        if (currentRow) {
          currentVersion = toDocumentVersion(currentRow);
        }
      }

      return {
        document: toDocumentSummary(updatedDoc ?? doc, currentVersion),
        version: toDocumentVersion(versionRow),
        job: toProcessingJob(jobRow),
      };
    });
  }

  async listDocuments(input: {
    userId: string;
    page: number;
    limit: number;
  }): Promise<ListDocumentsResponse> {
    const offset = (input.page - 1) * input.limit;

    const [countRow] = await this.db
      .select({ total: count() })
      .from(documents)
      .where(eq(documents.userId, input.userId));

    const total = Number(countRow?.total ?? 0);
    const totalPages = total === 0 ? 0 : Math.ceil(total / input.limit);

    const docRows = await this.db
      .select()
      .from(documents)
      .where(eq(documents.userId, input.userId))
      .orderBy(desc(documents.updatedAt), desc(documents.createdAt))
      .limit(input.limit)
      .offset(offset);

    const currentVersionIds = docRows
      .map((row) => row.currentVersionId)
      .filter((id): id is string => id !== null);

    const currentVersionMap = new Map<string, DocumentVersion>();
    if (currentVersionIds.length > 0) {
      const versionRows = await this.db
        .select()
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.userId, input.userId),
            inArray(documentVersions.id, currentVersionIds),
          ),
        );

      for (const row of versionRows) {
        currentVersionMap.set(row.id, toDocumentVersion(row));
      }
    }

    const items = docRows.map((doc) =>
      toDocumentSummary(
        doc,
        doc.currentVersionId ? (currentVersionMap.get(doc.currentVersionId) ?? null) : null,
      ),
    );

    return {
      items,
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages,
      },
    };
  }

  async getDocumentDetail(input: {
    userId: string;
    documentId: string;
  }): Promise<DocumentDetail | null> {
    const [doc] = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.id, input.documentId), eq(documents.userId, input.userId)))
      .limit(1);

    if (!doc) {
      return null;
    }

    const versionRows = await this.db
      .select()
      .from(documentVersions)
      .where(
        and(eq(documentVersions.documentId, doc.id), eq(documentVersions.userId, input.userId)),
      )
      .orderBy(desc(documentVersions.versionNumber));

    return {
      id: doc.id,
      title: doc.title,
      currentVersionId: doc.currentVersionId,
      versions: versionRows.map(toDocumentVersion),
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  async listDocumentVersions(input: {
    userId: string;
    documentId: string;
    page: number;
    limit: number;
  }): Promise<ListDocumentVersionsResponse | null> {
    const exists = await this.documentExistsForUser({
      userId: input.userId,
      documentId: input.documentId,
    });
    if (!exists) {
      return null;
    }

    const offset = (input.page - 1) * input.limit;

    const [countRow] = await this.db
      .select({ total: count() })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.documentId, input.documentId),
          eq(documentVersions.userId, input.userId),
        ),
      );

    const total = Number(countRow?.total ?? 0);
    const totalPages = total === 0 ? 0 : Math.ceil(total / input.limit);

    const versionRows = await this.db
      .select()
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.documentId, input.documentId),
          eq(documentVersions.userId, input.userId),
        ),
      )
      .orderBy(desc(documentVersions.versionNumber))
      .limit(input.limit)
      .offset(offset);

    return {
      items: versionRows.map(toDocumentVersion),
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages,
      },
    };
  }

  async getVersionStatus(input: {
    userId: string;
    versionId: string;
  }): Promise<VersionStatusResponse | null> {
    const [versionRow] = await this.db
      .select()
      .from(documentVersions)
      .where(
        and(eq(documentVersions.id, input.versionId), eq(documentVersions.userId, input.userId)),
      )
      .limit(1);

    if (!versionRow) {
      return null;
    }

    const [jobRow] = await this.db
      .select()
      .from(processingJobs)
      .where(
        and(
          eq(processingJobs.documentVersionId, versionRow.id),
          eq(processingJobs.userId, input.userId),
        ),
      )
      .orderBy(desc(processingJobs.createdAt))
      .limit(1);

    return {
      versionId: versionRow.id,
      documentId: versionRow.documentId,
      versionNumber: versionRow.versionNumber,
      status: versionRow.status,
      pageCount: versionRow.pageCount,
      errorMessage: versionRow.errorMessage,
      processedAt: versionRow.processedAt ? versionRow.processedAt.toISOString() : null,
      job: jobRow ? toProcessingJob(jobRow) : null,
    };
  }

  async getVersionSource(input: {
    userId: string;
    versionId: string;
  }): Promise<VersionSourceResponse | null> {
    const [versionRow] = await this.db
      .select({
        versionId: documentVersions.id,
        documentId: documentVersions.documentId,
        documentTitle: documents.title,
        versionNumber: documentVersions.versionNumber,
        originalFilename: documentVersions.originalFilename,
        pageCount: documentVersions.pageCount,
      })
      .from(documentVersions)
      .innerJoin(
        documents,
        and(eq(documents.id, documentVersions.documentId), eq(documents.userId, input.userId)),
      )
      .where(
        and(eq(documentVersions.id, input.versionId), eq(documentVersions.userId, input.userId)),
      )
      .limit(1);

    if (!versionRow) {
      return null;
    }

    const chunkRows = await this.db
      .select({
        id: documentChunks.id,
        chunkIndex: documentChunks.chunkIndex,
        content: documentChunks.content,
        pageStart: documentChunks.pageStart,
        pageEnd: documentChunks.pageEnd,
      })
      .from(documentChunks)
      .where(
        and(
          eq(documentChunks.documentVersionId, versionRow.versionId),
          eq(documentChunks.userId, input.userId),
        ),
      )
      .orderBy(asc(documentChunks.chunkIndex));

    return {
      versionId: versionRow.versionId,
      documentId: versionRow.documentId,
      documentTitle: versionRow.documentTitle,
      versionNumber: versionRow.versionNumber,
      originalFilename: versionRow.originalFilename,
      pageCount: versionRow.pageCount,
      chunks: chunkRows,
    };
  }

  async getVersionFileMeta(input: {
    userId: string;
    versionId: string;
  }): Promise<{ storageKey: string; mimeType: string; originalFilename: string } | null> {
    const [versionRow] = await this.db
      .select({
        storageKey: documentVersions.storageKey,
        mimeType: documentVersions.mimeType,
        originalFilename: documentVersions.originalFilename,
      })
      .from(documentVersions)
      .where(
        and(eq(documentVersions.id, input.versionId), eq(documentVersions.userId, input.userId)),
      )
      .limit(1);

    return versionRow ?? null;
  }
}

interface StoredDocumentRecord {
  id: string;
  userId: string;
  title: string;
  currentVersionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredVersionRecord {
  id: string;
  documentId: string;
  userId: string;
  versionNumber: number;
  originalFilename: string;
  storageKey: string;
  mimeType: string;
  fileSizeBytes: number;
  checksum: string;
  pageCount: number | null;
  status: 'UPLOADED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  errorMessage: string | null;
  createdAt: Date;
  processedAt: Date | null;
}

interface StoredJobRecord {
  id: string;
  documentVersionId: string;
  userId: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  attempts: number;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
}

/**
 * In-memory DocumentStore implementation for unit and API integration tests without PostgreSQL.
 */
export class InMemoryDocumentStore implements DocumentStore {
  private readonly docs = new Map<string, StoredDocumentRecord>();
  private readonly versions = new Map<string, StoredVersionRecord>();
  private readonly jobs = new Map<string, StoredJobRecord>();
  private readonly chunksByVersionId = new Map<string, SourceChunk[]>();
  private readonly docLocks = new Map<string, Promise<void>>();

  seedVersionChunks(versionId: string, chunks: SourceChunk[]): void {
    this.chunksByVersionId.set(
      versionId,
      [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex),
    );
  }

  private async withDocumentLock<T>(documentId: string, fn: () => Promise<T> | T): Promise<T> {
    const previous = this.docLocks.get(documentId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.docLocks.set(
      documentId,
      previous.then(() => current),
    );

    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async documentExistsForUser(input: { userId: string; documentId: string }): Promise<boolean> {
    const doc = this.docs.get(input.documentId);
    return Boolean(doc && doc.userId === input.userId);
  }

  async createDocumentWithInitialVersion(
    input: CreateDocumentWithVersionInput,
  ): Promise<DocumentUploadResponse> {
    const now = new Date();
    const doc: StoredDocumentRecord = {
      id: randomUUID(),
      userId: input.userId,
      title: input.title,
      currentVersionId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.docs.set(doc.id, doc);

    const version: StoredVersionRecord = {
      id: randomUUID(),
      documentId: doc.id,
      userId: input.userId,
      versionNumber: 1,
      originalFilename: input.originalFilename,
      storageKey: input.storageKey,
      mimeType: input.mimeType,
      fileSizeBytes: input.fileSizeBytes,
      checksum: input.checksum,
      pageCount: null,
      status: 'UPLOADED',
      errorMessage: null,
      createdAt: now,
      processedAt: null,
    };
    this.versions.set(version.id, version);

    const job: StoredJobRecord = {
      id: randomUUID(),
      documentVersionId: version.id,
      userId: input.userId,
      status: 'PENDING',
      attempts: 0,
      errorMessage: null,
      startedAt: null,
      completedAt: null,
      createdAt: now,
    };
    this.jobs.set(job.id, job);

    return {
      document: toDocumentSummary(doc, null),
      version: toDocumentVersion(version),
      job: toProcessingJob(job),
    };
  }

  async addDocumentVersion(input: AddDocumentVersionInput): Promise<DocumentUploadResponse> {
    return this.withDocumentLock(input.documentId, () => {
      const doc = this.docs.get(input.documentId);
      if (!doc || doc.userId !== input.userId) {
        throw new DocumentNotFoundError();
      }

      let maxVersion = 0;
      for (const version of this.versions.values()) {
        if (version.documentId === doc.id && version.userId === input.userId) {
          if (version.versionNumber > maxVersion) {
            maxVersion = version.versionNumber;
          }
        }
      }

      const now = new Date();
      doc.updatedAt = now;

      const version: StoredVersionRecord = {
        id: randomUUID(),
        documentId: doc.id,
        userId: input.userId,
        versionNumber: maxVersion + 1,
        originalFilename: input.originalFilename,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        fileSizeBytes: input.fileSizeBytes,
        checksum: input.checksum,
        pageCount: null,
        status: 'UPLOADED',
        errorMessage: null,
        createdAt: now,
        processedAt: null,
      };
      this.versions.set(version.id, version);

      const job: StoredJobRecord = {
        id: randomUUID(),
        documentVersionId: version.id,
        userId: input.userId,
        status: 'PENDING',
        attempts: 0,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        createdAt: now,
      };
      this.jobs.set(job.id, job);

      const currentVersionRow = doc.currentVersionId
        ? (this.versions.get(doc.currentVersionId) ?? null)
        : null;

      return {
        document: toDocumentSummary(
          doc,
          currentVersionRow ? toDocumentVersion(currentVersionRow) : null,
        ),
        version: toDocumentVersion(version),
        job: toProcessingJob(job),
      };
    });
  }

  async listDocuments(input: {
    userId: string;
    page: number;
    limit: number;
  }): Promise<ListDocumentsResponse> {
    const all = Array.from(this.docs.values())
      .filter((doc) => doc.userId === input.userId)
      .sort(
        (a, b) =>
          b.updatedAt.getTime() - a.updatedAt.getTime() ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );

    const total = all.length;
    const totalPages = total === 0 ? 0 : Math.ceil(total / input.limit);
    const offset = (input.page - 1) * input.limit;
    const sliced = all.slice(offset, offset + input.limit);

    const items = sliced.map((doc) => {
      const currentVersionRow = doc.currentVersionId
        ? (this.versions.get(doc.currentVersionId) ?? null)
        : null;
      return toDocumentSummary(
        doc,
        currentVersionRow && currentVersionRow.userId === input.userId
          ? toDocumentVersion(currentVersionRow)
          : null,
      );
    });

    return {
      items,
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages,
      },
    };
  }

  async getDocumentDetail(input: {
    userId: string;
    documentId: string;
  }): Promise<DocumentDetail | null> {
    const doc = this.docs.get(input.documentId);
    if (!doc || doc.userId !== input.userId) {
      return null;
    }

    const docVersions = Array.from(this.versions.values())
      .filter((v) => v.documentId === doc.id && v.userId === input.userId)
      .sort((a, b) => b.versionNumber - a.versionNumber)
      .map(toDocumentVersion);

    return {
      id: doc.id,
      title: doc.title,
      currentVersionId: doc.currentVersionId,
      versions: docVersions,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  async listDocumentVersions(input: {
    userId: string;
    documentId: string;
    page: number;
    limit: number;
  }): Promise<ListDocumentVersionsResponse | null> {
    const exists = await this.documentExistsForUser({
      userId: input.userId,
      documentId: input.documentId,
    });
    if (!exists) {
      return null;
    }

    const all = Array.from(this.versions.values())
      .filter((v) => v.documentId === input.documentId && v.userId === input.userId)
      .sort((a, b) => b.versionNumber - a.versionNumber);

    const total = all.length;
    const totalPages = total === 0 ? 0 : Math.ceil(total / input.limit);
    const offset = (input.page - 1) * input.limit;
    const items = all.slice(offset, offset + input.limit).map(toDocumentVersion);

    return {
      items,
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages,
      },
    };
  }

  async getVersionStatus(input: {
    userId: string;
    versionId: string;
  }): Promise<VersionStatusResponse | null> {
    const version = this.versions.get(input.versionId);
    if (!version || version.userId !== input.userId) {
      return null;
    }

    const matchingJobs = Array.from(this.jobs.values())
      .filter((j) => j.documentVersionId === version.id && j.userId === input.userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const latestJob = matchingJobs[0] ?? null;

    return {
      versionId: version.id,
      documentId: version.documentId,
      versionNumber: version.versionNumber,
      status: version.status,
      pageCount: version.pageCount,
      errorMessage: version.errorMessage,
      processedAt: version.processedAt ? version.processedAt.toISOString() : null,
      job: latestJob ? toProcessingJob(latestJob) : null,
    };
  }

  async getVersionSource(input: {
    userId: string;
    versionId: string;
  }): Promise<VersionSourceResponse | null> {
    const version = this.versions.get(input.versionId);
    if (!version || version.userId !== input.userId) {
      return null;
    }

    const doc = this.docs.get(version.documentId);
    if (!doc || doc.userId !== input.userId) {
      return null;
    }

    return {
      versionId: version.id,
      documentId: version.documentId,
      documentTitle: doc.title,
      versionNumber: version.versionNumber,
      originalFilename: version.originalFilename,
      pageCount: version.pageCount,
      chunks: this.chunksByVersionId.get(version.id) ?? [],
    };
  }

  async getVersionFileMeta(input: {
    userId: string;
    versionId: string;
  }): Promise<{ storageKey: string; mimeType: string; originalFilename: string } | null> {
    const version = this.versions.get(input.versionId);
    if (!version || version.userId !== input.userId) {
      return null;
    }

    return {
      storageKey: version.storageKey,
      mimeType: version.mimeType,
      originalFilename: version.originalFilename,
    };
  }
}
