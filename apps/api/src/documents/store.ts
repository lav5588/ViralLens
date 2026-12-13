import { randomUUID } from 'node:crypto';
import {
  conversations,
  documentChunks,
  documentDeletionJobs,
  documents,
  documentVersions,
  messageSources,
  processingJobs,
  withTransaction,
  type Database,
} from '@virallens/db';
import type {
  DeleteDocumentResponse,
  DeleteVersionResponse,
  DeletionJobStatus,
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
import { sanitizeStorageError, type StorageService } from '@virallens/storage';
import { and, asc, count, desc, eq, ilike, inArray, isNull, ne, sql } from 'drizzle-orm';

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
    search?: string;
  }): Promise<ListDocumentsResponse>;
  getDocumentDetail(input: { userId: string; documentId: string }): Promise<DocumentDetail | null>;
  updateDocumentTitle(input: {
    userId: string;
    documentId: string;
    title: string;
  }): Promise<DocumentSummary | null>;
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
  deleteDocument(input: {
    userId: string;
    documentId: string;
    storageService: StorageService;
  }): Promise<DeleteDocumentResponse | null>;
  deleteDocumentVersion(input: {
    userId: string;
    versionId: string;
    storageService?: StorageService;
  }): Promise<DeleteVersionResponse | null>;
  getDocumentDeletionStatus(input: {
    userId: string;
    documentId: string;
  }): Promise<DeleteDocumentResponse | null>;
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
      .where(
        and(
          eq(documents.id, input.documentId),
          eq(documents.userId, input.userId),
          isNull(documents.deletedAt),
        ),
      )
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
        .where(
          and(
            eq(documents.id, input.documentId),
            eq(documents.userId, input.userId),
            isNull(documents.deletedAt),
          ),
        )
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
    search?: string;
  }): Promise<ListDocumentsResponse> {
    const offset = (input.page - 1) * input.limit;
    const trimmedSearch = input.search?.trim();
    const searchPattern = trimmedSearch
      ? `%${trimmedSearch.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`
      : null;
    const whereClause = searchPattern
      ? and(
          eq(documents.userId, input.userId),
          isNull(documents.deletedAt),
          ilike(documents.title, searchPattern),
        )
      : and(eq(documents.userId, input.userId), isNull(documents.deletedAt));

    const [countRow] = await this.db.select({ total: count() }).from(documents).where(whereClause);

    const total = Number(countRow?.total ?? 0);
    const totalPages = total === 0 ? 0 : Math.ceil(total / input.limit);

    const docRows = await this.db
      .select()
      .from(documents)
      .where(whereClause)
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
      .where(
        and(
          eq(documents.id, input.documentId),
          eq(documents.userId, input.userId),
          isNull(documents.deletedAt),
        ),
      )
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

  async updateDocumentTitle(input: {
    userId: string;
    documentId: string;
    title: string;
  }): Promise<DocumentSummary | null> {
    const [updated] = await this.db
      .update(documents)
      .set({
        title: input.title.trim(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(documents.id, input.documentId),
          eq(documents.userId, input.userId),
          isNull(documents.deletedAt),
        ),
      )
      .returning();

    if (!updated) {
      return null;
    }

    let currentVersion: DocumentVersion | null = null;
    if (updated.currentVersionId) {
      const [verRow] = await this.db
        .select()
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.id, updated.currentVersionId),
            eq(documentVersions.userId, input.userId),
          ),
        )
        .limit(1);
      if (verRow) {
        currentVersion = toDocumentVersion(verRow);
      }
    }

    return {
      id: updated.id,
      title: updated.title,
      currentVersionId: updated.currentVersionId,
      currentVersion,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async getVersionStatus(input: {
    userId: string;
    versionId: string;
  }): Promise<VersionStatusResponse | null> {
    const [versionRow] = await this.db
      .select({
        version: documentVersions,
      })
      .from(documentVersions)
      .innerJoin(
        documents,
        and(
          eq(documents.id, documentVersions.documentId),
          eq(documents.userId, input.userId),
          isNull(documents.deletedAt),
        ),
      )
      .where(
        and(eq(documentVersions.id, input.versionId), eq(documentVersions.userId, input.userId)),
      )
      .limit(1);

    if (!versionRow) {
      return null;
    }

    const version = versionRow.version;

    const [jobRow] = await this.db
      .select()
      .from(processingJobs)
      .where(
        and(
          eq(processingJobs.documentVersionId, version.id),
          eq(processingJobs.userId, input.userId),
        ),
      )
      .orderBy(desc(processingJobs.createdAt))
      .limit(1);

    return {
      versionId: version.id,
      documentId: version.documentId,
      versionNumber: version.versionNumber,
      status: version.status,
      pageCount: version.pageCount,
      errorMessage: version.errorMessage,
      processedAt: version.processedAt ? version.processedAt.toISOString() : null,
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
        and(
          eq(documents.id, documentVersions.documentId),
          eq(documents.userId, input.userId),
          isNull(documents.deletedAt),
        ),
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
      .innerJoin(
        documents,
        and(
          eq(documents.id, documentVersions.documentId),
          eq(documents.userId, input.userId),
          isNull(documents.deletedAt),
        ),
      )
      .where(
        and(eq(documentVersions.id, input.versionId), eq(documentVersions.userId, input.userId)),
      )
      .limit(1);

    return versionRow ?? null;
  }

  async getDocumentDeletionStatus(input: {
    userId: string;
    documentId: string;
  }): Promise<DeleteDocumentResponse | null> {
    const [job] = await this.db
      .select()
      .from(documentDeletionJobs)
      .where(
        and(
          eq(documentDeletionJobs.documentId, input.documentId),
          eq(documentDeletionJobs.userId, input.userId),
        ),
      )
      .limit(1);

    if (!job) {
      return null;
    }

    return toDeleteDocumentResponse(job);
  }

  async deleteDocumentVersion(input: {
    userId: string;
    versionId: string;
    storageService?: StorageService;
  }): Promise<DeleteVersionResponse | null> {
    const outcome = await withTransaction(this.db, async (tx) => {
      const [versionRow] = await tx
        .select({
          id: documentVersions.id,
          documentId: documentVersions.documentId,
          storageKey: documentVersions.storageKey,
        })
        .from(documentVersions)
        .where(
          and(eq(documentVersions.id, input.versionId), eq(documentVersions.userId, input.userId)),
        )
        .limit(1);

      if (!versionRow) {
        return null;
      }

      const lockResult = await tx.execute<{
        id: string;
        current_version_id: string | null;
      }>(sql`
        SELECT id, current_version_id
        FROM documents
        WHERE id = ${versionRow.documentId}::uuid
          AND user_id = ${input.userId}::uuid
          AND deleted_at IS NULL
        FOR UPDATE
      `);
      const lockedDoc = lockResult.rows[0];
      if (!lockedDoc) {
        return null;
      }

      let nextCurrentVersionId = lockedDoc.current_version_id;
      if (lockedDoc.current_version_id === versionRow.id) {
        const [fallback] = await tx
          .select({ id: documentVersions.id })
          .from(documentVersions)
          .where(
            and(
              eq(documentVersions.documentId, versionRow.documentId),
              eq(documentVersions.userId, input.userId),
              eq(documentVersions.status, 'COMPLETED'),
              ne(documentVersions.id, versionRow.id),
            ),
          )
          .orderBy(desc(documentVersions.versionNumber))
          .limit(1);

        nextCurrentVersionId = fallback?.id ?? null;

        await tx
          .update(documents)
          .set({
            currentVersionId: nextCurrentVersionId,
            updatedAt: new Date(),
          })
          .where(and(eq(documents.id, versionRow.documentId), eq(documents.userId, input.userId)));
      }

      await tx
        .update(conversations)
        .set({ selectedVersionId: null, updatedAt: new Date() })
        .where(
          and(
            eq(conversations.selectedVersionId, versionRow.id),
            eq(conversations.userId, input.userId),
          ),
        );

      const chunkRows = await tx
        .select({ id: documentChunks.id })
        .from(documentChunks)
        .where(
          and(
            eq(documentChunks.documentVersionId, versionRow.id),
            eq(documentChunks.userId, input.userId),
          ),
        );
      if (chunkRows.length > 0) {
        await tx.delete(messageSources).where(
          and(
            inArray(
              messageSources.chunkId,
              chunkRows.map((c) => c.id),
            ),
            eq(messageSources.userId, input.userId),
          ),
        );
      }

      await tx
        .delete(processingJobs)
        .where(
          and(
            eq(processingJobs.documentVersionId, versionRow.id),
            eq(processingJobs.userId, input.userId),
          ),
        );
      await tx
        .delete(documentChunks)
        .where(
          and(
            eq(documentChunks.documentVersionId, versionRow.id),
            eq(documentChunks.userId, input.userId),
          ),
        );
      await tx
        .delete(documentVersions)
        .where(
          and(eq(documentVersions.id, versionRow.id), eq(documentVersions.userId, input.userId)),
        );

      return {
        documentId: versionRow.documentId,
        versionId: versionRow.id,
        storageKey: versionRow.storageKey,
        currentVersionId: nextCurrentVersionId,
      };
    });

    if (!outcome) {
      return null;
    }

    if (input.storageService) {
      try {
        await input.storageService.delete(outcome.storageKey);
      } catch (err) {
        console.warn(`[api] failed to delete version storage object: ${sanitizeStorageError(err)}`);
      }
    }

    return {
      documentId: outcome.documentId,
      versionId: outcome.versionId,
      deleted: true,
      currentVersionId: outcome.currentVersionId,
    };
  }

  async deleteDocument(input: {
    userId: string;
    documentId: string;
    storageService: StorageService;
  }): Promise<DeleteDocumentResponse | null> {
    const job = await withTransaction(this.db, async (tx) => {
      const [existingJob] = await tx
        .select()
        .from(documentDeletionJobs)
        .where(
          and(
            eq(documentDeletionJobs.documentId, input.documentId),
            eq(documentDeletionJobs.userId, input.userId),
          ),
        )
        .for('update')
        .limit(1);

      if (existingJob) {
        return existingJob;
      }

      const [doc] = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.id, input.documentId), eq(documents.userId, input.userId)))
        .for('update')
        .limit(1);

      if (!doc) {
        return null;
      }

      const now = new Date();
      await tx
        .update(documents)
        .set({
          deletedAt: doc.deletedAt ?? now,
          currentVersionId: null,
          updatedAt: now,
        })
        .where(and(eq(documents.id, doc.id), eq(documents.userId, input.userId)));

      const versionRows = await tx
        .select({
          id: documentVersions.id,
          storageKey: documentVersions.storageKey,
        })
        .from(documentVersions)
        .where(
          and(eq(documentVersions.documentId, doc.id), eq(documentVersions.userId, input.userId)),
        );

      const versionIds = versionRows.map((row) => row.id);
      const storageKeys = Array.from(new Set(versionRows.map((row) => row.storageKey)));

      if (versionIds.length > 0) {
        await tx
          .update(processingJobs)
          .set({
            status: 'CANCELLED',
            completedAt: now,
            leaseExpiresAt: null,
            workerId: null,
            errorMessage: 'Cancelled due to document deletion',
          })
          .where(
            and(
              eq(processingJobs.userId, input.userId),
              inArray(processingJobs.documentVersionId, versionIds),
              inArray(processingJobs.status, ['PENDING', 'RUNNING']),
            ),
          );
      }

      await tx
        .update(conversations)
        .set({
          selectedDocumentId: null,
          selectedVersionId: null,
          updatedAt: now,
        })
        .where(
          and(eq(conversations.userId, input.userId), eq(conversations.selectedDocumentId, doc.id)),
        );

      const [createdJob] = await tx
        .insert(documentDeletionJobs)
        .values({
          documentId: doc.id,
          userId: input.userId,
          status: 'PENDING',
          storageKeys,
          attempts: 0,
          nextRetryAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (!createdJob) {
        throw new Error('Failed to create document deletion outbox job');
      }

      return createdJob;
    });

    if (!job) {
      return null;
    }

    if (job.status === 'COMPLETED') {
      return toDeleteDocumentResponse(job);
    }

    return executePostgresDeletionJob(this.db, job, input.storageService);
  }
}

function toDeleteDocumentResponse(
  job: typeof documentDeletionJobs.$inferSelect,
): DeleteDocumentResponse {
  return {
    documentId: job.documentId,
    deleted: true,
    storageObjectsPendingCleanup: job.status !== 'COMPLETED',
    status: job.status,
    attempts: job.attempts,
    lastError: job.lastError,
    completedAt: job.completedAt ? job.completedAt.toISOString() : null,
  };
}

/**
 * Executes or retries a document deletion outbox job:
 * 1) Applies the message/citation deletion policy and removes DB records.
 * 2) Deletes all snapshotted storage objects and marks COMPLETED only after confirmation.
 */
export async function executePostgresDeletionJob(
  db: Database,
  initialJob: typeof documentDeletionJobs.$inferSelect,
  storageService: StorageService,
): Promise<DeleteDocumentResponse> {
  if (initialJob.status === 'COMPLETED') {
    return toDeleteDocumentResponse(initialJob);
  }

  const startedNow = new Date();
  await db
    .update(documentDeletionJobs)
    .set({
      status: 'RUNNING',
      startedAt: initialJob.startedAt ?? startedNow,
      updatedAt: startedNow,
    })
    .where(eq(documentDeletionJobs.id, initialJob.id));

  let job = initialJob;

  if (!job.dbCleanedAt) {
    const dbCleanedNow = new Date();
    await withTransaction(db, async (tx) => {
      // Policy: delete assistant messages whose evidence came exclusively from the deleted document.
      await tx.execute(sql`
        DELETE FROM messages m
        WHERE m.user_id = ${job.userId}::uuid
          AND m.role = 'ASSISTANT'
          AND EXISTS (
            SELECT 1
            FROM message_sources ms
            INNER JOIN document_chunks dc
              ON dc.id = ms.chunk_id
              AND dc.user_id = ms.user_id
            WHERE ms.message_id = m.id
              AND ms.user_id = m.user_id
              AND dc.document_id = ${job.documentId}::uuid
          )
          AND NOT EXISTS (
            SELECT 1
            FROM message_sources ms
            INNER JOIN document_chunks dc
              ON dc.id = ms.chunk_id
              AND dc.user_id = ms.user_id
            WHERE ms.message_id = m.id
              AND ms.user_id = m.user_id
              AND dc.document_id <> ${job.documentId}::uuid
          )
      `);

      // Policy: remove citations to deleted chunks on mixed-evidence messages while preserving the message.
      await tx.execute(sql`
        DELETE FROM message_sources ms
        USING document_chunks dc
        WHERE ms.chunk_id = dc.id
          AND ms.user_id = dc.user_id
          AND ms.user_id = ${job.userId}::uuid
          AND dc.document_id = ${job.documentId}::uuid
      `);

      await tx
        .delete(documentChunks)
        .where(
          and(eq(documentChunks.documentId, job.documentId), eq(documentChunks.userId, job.userId)),
        );

      const versionRows = await tx
        .select({ id: documentVersions.id })
        .from(documentVersions)
        .where(
          and(
            eq(documentVersions.documentId, job.documentId),
            eq(documentVersions.userId, job.userId),
          ),
        );

      const versionIds = versionRows.map((row) => row.id);
      if (versionIds.length > 0) {
        await tx
          .delete(processingJobs)
          .where(
            and(
              eq(processingJobs.userId, job.userId),
              inArray(processingJobs.documentVersionId, versionIds),
            ),
          );
      }

      await tx
        .update(conversations)
        .set({
          selectedDocumentId: null,
          selectedVersionId: null,
          updatedAt: dbCleanedNow,
        })
        .where(
          and(
            eq(conversations.userId, job.userId),
            eq(conversations.selectedDocumentId, job.documentId),
          ),
        );

      await tx
        .update(documents)
        .set({ currentVersionId: null, updatedAt: dbCleanedNow })
        .where(and(eq(documents.id, job.documentId), eq(documents.userId, job.userId)));

      await tx
        .delete(documentVersions)
        .where(
          and(
            eq(documentVersions.documentId, job.documentId),
            eq(documentVersions.userId, job.userId),
          ),
        );

      await tx
        .delete(documents)
        .where(and(eq(documents.id, job.documentId), eq(documents.userId, job.userId)));

      const [updated] = await tx
        .update(documentDeletionJobs)
        .set({
          dbCleanedAt: dbCleanedNow,
          updatedAt: dbCleanedNow,
        })
        .where(eq(documentDeletionJobs.id, job.id))
        .returning();

      if (updated) {
        job = updated;
      }
    });
  }

  if (!job.storageCleanedAt) {
    try {
      for (const storageKey of job.storageKeys) {
        await storageService.delete(storageKey);
      }
    } catch (error) {
      const sanitized = sanitizeStorageError(error);
      const nextAttempts = job.attempts + 1;
      const backoffMs = Math.min(300_000, 5_000 * 2 ** Math.min(nextAttempts, 6));
      const failedAt = new Date();
      const [failedJob] = await db
        .update(documentDeletionJobs)
        .set({
          status: 'FAILED',
          attempts: nextAttempts,
          lastError: sanitized,
          nextRetryAt: new Date(failedAt.getTime() + backoffMs),
          updatedAt: failedAt,
        })
        .where(eq(documentDeletionJobs.id, job.id))
        .returning();

      return toDeleteDocumentResponse(failedJob ?? job);
    }
  }

  const completedAt = new Date();
  const [completedJob] = await db
    .update(documentDeletionJobs)
    .set({
      status: 'COMPLETED',
      storageCleanedAt: job.storageCleanedAt ?? completedAt,
      completedAt,
      lastError: null,
      updatedAt: completedAt,
    })
    .where(eq(documentDeletionJobs.id, job.id))
    .returning();

  return toDeleteDocumentResponse(completedJob ?? job);
}

interface StoredDocumentRecord {
  id: string;
  userId: string;
  title: string;
  currentVersionId: string | null;
  deletedAt: Date | null;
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
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  attempts: number;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
}

interface StoredDeletionJobRecord {
  documentId: string;
  userId: string;
  status: DeletionJobStatus;
  storageKeys: string[];
  dbCleanedAt: Date | null;
  storageCleanedAt: Date | null;
  attempts: number;
  lastError: string | null;
  completedAt: Date | null;
}

/**
 * In-memory DocumentStore implementation for unit and API integration tests without PostgreSQL.
 */
export class InMemoryDocumentStore implements DocumentStore {
  private readonly docs = new Map<string, StoredDocumentRecord>();
  private readonly versions = new Map<string, StoredVersionRecord>();
  private readonly jobs = new Map<string, StoredJobRecord>();
  private readonly deletionJobs = new Map<string, StoredDeletionJobRecord>();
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
    return Boolean(doc && doc.userId === input.userId && doc.deletedAt === null);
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
      deletedAt: null,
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
      if (!doc || doc.userId !== input.userId || doc.deletedAt !== null) {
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
    search?: string;
  }): Promise<ListDocumentsResponse> {
    const normalizedSearch = input.search?.trim().toLowerCase() ?? '';
    const all = Array.from(this.docs.values())
      .filter((doc) => {
        if (doc.userId !== input.userId || doc.deletedAt !== null) {
          return false;
        }
        if (!normalizedSearch) {
          return true;
        }
        return doc.title.toLowerCase().includes(normalizedSearch);
      })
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
    if (!doc || doc.userId !== input.userId || doc.deletedAt !== null) {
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

  async updateDocumentTitle(input: {
    userId: string;
    documentId: string;
    title: string;
  }): Promise<DocumentSummary | null> {
    const doc = this.docs.get(input.documentId);
    if (!doc || doc.userId !== input.userId || doc.deletedAt !== null) {
      return null;
    }

    doc.title = input.title.trim();
    doc.updatedAt = new Date();
    const currentVersion = doc.currentVersionId
      ? (this.versions.get(doc.currentVersionId) ?? null)
      : null;

    return {
      id: doc.id,
      title: doc.title,
      currentVersionId: doc.currentVersionId,
      currentVersion: currentVersion ? toDocumentVersion(currentVersion) : null,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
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

    const doc = this.docs.get(version.documentId);
    if (!doc || doc.userId !== input.userId || doc.deletedAt !== null) {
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
    if (!doc || doc.userId !== input.userId || doc.deletedAt !== null) {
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

    const doc = this.docs.get(version.documentId);
    if (!doc || doc.userId !== input.userId || doc.deletedAt !== null) {
      return null;
    }

    return {
      storageKey: version.storageKey,
      mimeType: version.mimeType,
      originalFilename: version.originalFilename,
    };
  }

  async deleteDocumentVersion(input: {
    userId: string;
    versionId: string;
    storageService?: StorageService;
  }): Promise<DeleteVersionResponse | null> {
    const version = this.versions.get(input.versionId);
    if (!version || version.userId !== input.userId) {
      return null;
    }

    const doc = this.docs.get(version.documentId);
    if (!doc || doc.userId !== input.userId || doc.deletedAt !== null) {
      return null;
    }

    if (doc.currentVersionId === version.id) {
      const remaining = Array.from(this.versions.values())
        .filter(
          (v) =>
            v.documentId === doc.id &&
            v.userId === input.userId &&
            v.id !== version.id &&
            v.status === 'COMPLETED',
        )
        .sort((a, b) => b.versionNumber - a.versionNumber);
      doc.currentVersionId = remaining[0]?.id ?? null;
      doc.updatedAt = new Date();
    }

    this.versions.delete(version.id);
    this.chunksByVersionId.delete(version.id);
    for (const [jobId, job] of this.jobs.entries()) {
      if (job.documentVersionId === version.id) {
        this.jobs.delete(jobId);
      }
    }

    if (input.storageService) {
      try {
        await input.storageService.delete(version.storageKey);
      } catch {
        // Ignore storage cleanup errors in memory test store
      }
    }

    return {
      documentId: doc.id,
      versionId: version.id,
      deleted: true,
      currentVersionId: doc.currentVersionId,
    };
  }

  async getDocumentDeletionStatus(input: {
    userId: string;
    documentId: string;
  }): Promise<DeleteDocumentResponse | null> {
    const job = this.deletionJobs.get(`${input.userId}:${input.documentId}`);
    if (!job) {
      return null;
    }
    return {
      documentId: job.documentId,
      deleted: true,
      storageObjectsPendingCleanup: job.status !== 'COMPLETED',
      status: job.status,
      attempts: job.attempts,
      lastError: job.lastError,
      completedAt: job.completedAt ? job.completedAt.toISOString() : null,
    };
  }

  async deleteDocument(input: {
    userId: string;
    documentId: string;
    storageService: StorageService;
  }): Promise<DeleteDocumentResponse | null> {
    return this.withDocumentLock(input.documentId, async () => {
      const key = `${input.userId}:${input.documentId}`;
      let job = this.deletionJobs.get(key);

      if (!job) {
        const doc = this.docs.get(input.documentId);
        if (!doc || doc.userId !== input.userId) {
          return null;
        }

        const now = new Date();
        doc.deletedAt = doc.deletedAt ?? now;
        doc.currentVersionId = null;
        doc.updatedAt = now;

        const docVersions = Array.from(this.versions.values()).filter(
          (v) => v.documentId === doc.id && v.userId === input.userId,
        );
        const versionIds = new Set(docVersions.map((v) => v.id));
        const storageKeys = Array.from(new Set(docVersions.map((v) => v.storageKey)));

        for (const processingJob of this.jobs.values()) {
          if (
            processingJob.userId === input.userId &&
            versionIds.has(processingJob.documentVersionId) &&
            (processingJob.status === 'PENDING' || processingJob.status === 'RUNNING')
          ) {
            processingJob.status = 'CANCELLED';
            processingJob.completedAt = now;
            processingJob.errorMessage = 'Cancelled due to document deletion';
          }
        }

        job = {
          documentId: doc.id,
          userId: input.userId,
          status: 'PENDING',
          storageKeys,
          dbCleanedAt: null,
          storageCleanedAt: null,
          attempts: 0,
          lastError: null,
          completedAt: null,
        };
        this.deletionJobs.set(key, job);
      }

      if (job.status === 'COMPLETED') {
        return {
          documentId: job.documentId,
          deleted: true,
          storageObjectsPendingCleanup: false,
          status: 'COMPLETED',
          attempts: job.attempts,
          lastError: null,
          completedAt: job.completedAt ? job.completedAt.toISOString() : null,
        };
      }

      job.status = 'RUNNING';
      if (!job.dbCleanedAt) {
        const docVersions = Array.from(this.versions.values()).filter(
          (v) => v.documentId === input.documentId && v.userId === input.userId,
        );
        for (const version of docVersions) {
          this.chunksByVersionId.delete(version.id);
          for (const [jobId, processingJob] of this.jobs.entries()) {
            if (processingJob.documentVersionId === version.id) {
              this.jobs.delete(jobId);
            }
          }
          this.versions.delete(version.id);
        }
        this.docs.delete(input.documentId);
        job.dbCleanedAt = new Date();
      }

      if (!job.storageCleanedAt) {
        try {
          for (const storageKey of job.storageKeys) {
            await input.storageService.delete(storageKey);
          }
        } catch (error) {
          job.attempts += 1;
          job.status = 'FAILED';
          job.lastError = sanitizeStorageError(error);
          return {
            documentId: job.documentId,
            deleted: true,
            storageObjectsPendingCleanup: true,
            status: job.status,
            attempts: job.attempts,
            lastError: job.lastError,
            completedAt: null,
          };
        }
      }

      const completedAt = new Date();
      job.storageCleanedAt = job.storageCleanedAt ?? completedAt;
      job.completedAt = completedAt;
      job.status = 'COMPLETED';
      job.lastError = null;

      return {
        documentId: job.documentId,
        deleted: true,
        storageObjectsPendingCleanup: false,
        status: 'COMPLETED',
        attempts: job.attempts,
        lastError: null,
        completedAt: completedAt.toISOString(),
      };
    });
  }
}
