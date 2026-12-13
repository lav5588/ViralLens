import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const VERSION_STATUSES = ['UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

export const JOB_STATUSES = ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const DELETION_JOB_STATUSES = ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED'] as const;
export type DeletionJobStatus = (typeof DELETION_JOB_STATUSES)[number];

export const MESSAGE_ROLES = ['USER', 'ASSISTANT'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

/**
 * Custom pgvector column type storing number[] embeddings.
 * Actual column dimension is enforced by the SQL migration using EMBEDDING_DIMENSIONS.
 */
export const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector';
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: string): number[] {
    const trimmed = value.trim();
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
      return [];
    }
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) {
      return [];
    }
    return inner.split(',').map((part) => Number(part));
  },
});

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 150 }),
  email: varchar('email', { length: 320 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_sessions_user_id').on(table.userId),
    index('idx_sessions_expires_at').on(table.expiresAt),
  ],
);

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }).notNull(),
    currentVersionId: uuid('current_version_id'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_documents_id_user').on(table.id, table.userId),
    index('idx_documents_user_updated_at').on(table.userId, table.updatedAt),
  ],
);

export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id').notNull(),
    userId: uuid('user_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    originalFilename: varchar('original_filename', { length: 512 }).notNull(),
    storageKey: text('storage_key').notNull().unique(),
    mimeType: varchar('mime_type', { length: 150 }).notNull(),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }).notNull(),
    checksum: varchar('checksum', { length: 128 }),
    pageCount: integer('page_count'),
    status: varchar('status', { length: 20 }).$type<VersionStatus>().notNull(),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      columns: [table.documentId, table.userId],
      foreignColumns: [documents.id, documents.userId],
      name: 'fk_document_versions_document_user',
    }).onDelete('cascade'),
    unique('uq_document_versions_doc_version_num').on(table.documentId, table.versionNumber),
    unique('uq_document_versions_doc_id_user').on(table.documentId, table.id, table.userId),
    unique('uq_document_versions_id_user').on(table.id, table.userId),
    index('idx_document_versions_document_status').on(table.documentId, table.status),
    index('idx_document_versions_user_created_at').on(table.userId, table.createdAt),
    check('chk_document_versions_num_positive', sql`${table.versionNumber} > 0`),
    check(
      'chk_document_versions_status',
      sql`${table.status} IN ('UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED')`,
    ),
  ],
);

export const documentChunks = pgTable(
  'document_chunks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id').notNull(),
    documentVersionId: uuid('document_version_id').notNull(),
    userId: uuid('user_id').notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    content: text('content').notNull(),
    pageStart: integer('page_start'),
    pageEnd: integer('page_end'),
    tokenCount: integer('token_count'),
    embedding: vector('embedding'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.documentId, table.documentVersionId, table.userId],
      foreignColumns: [documentVersions.documentId, documentVersions.id, documentVersions.userId],
      name: 'fk_document_chunks_version_owner',
    }).onDelete('cascade'),
    unique('uq_document_chunks_version_index').on(table.documentVersionId, table.chunkIndex),
    unique('uq_document_chunks_id_user').on(table.id, table.userId),
    index('idx_document_chunks_user_doc_version').on(
      table.userId,
      table.documentId,
      table.documentVersionId,
    ),
    index('idx_document_chunks_version_chunk_index').on(table.documentVersionId, table.chunkIndex),
  ],
);

export const processingJobs = pgTable(
  'processing_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentVersionId: uuid('document_version_id').notNull(),
    userId: uuid('user_id').notNull(),
    status: varchar('status', { length: 20 }).$type<JobStatus>().notNull(),
    attempts: integer('attempts').default(0).notNull(),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    workerId: varchar('worker_id', { length: 128 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.documentVersionId, table.userId],
      foreignColumns: [documentVersions.id, documentVersions.userId],
      name: 'fk_processing_jobs_version_user',
    }).onDelete('cascade'),
    index('idx_processing_jobs_status_created_at').on(table.status, table.createdAt),
    index('idx_processing_jobs_version_created_at').on(table.documentVersionId, table.createdAt),
    check(
      'chk_processing_jobs_status',
      sql`${table.status} IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')`,
    ),
  ],
);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }),
    selectedDocumentId: uuid('selected_document_id'),
    selectedVersionId: uuid('selected_version_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.selectedDocumentId, table.userId],
      foreignColumns: [documents.id, documents.userId],
      name: 'fk_conversations_document_user',
    }),
    foreignKey({
      columns: [table.selectedDocumentId, table.selectedVersionId, table.userId],
      foreignColumns: [documentVersions.documentId, documentVersions.id, documentVersions.userId],
      name: 'fk_conversations_version_user',
    }),
    unique('uq_conversations_id_user').on(table.id, table.userId),
    index('idx_conversations_user_updated_at').on(table.userId, table.updatedAt),
    check(
      'chk_conversations_version_requires_document',
      sql`${table.selectedVersionId} IS NULL OR ${table.selectedDocumentId} IS NOT NULL`,
    ),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: varchar('role', { length: 20 }).$type<MessageRole>().notNull(),
    content: text('content').notNull(),
    scopedDocuments: jsonb('scoped_documents').$type<Array<{
      documentId: string;
      documentTitle: string;
      versionId?: string | null;
      versionNumber?: number | null;
    }> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.conversationId, table.userId],
      foreignColumns: [conversations.id, conversations.userId],
      name: 'fk_messages_conversation_user',
    }).onDelete('cascade'),
    unique('uq_messages_id_user').on(table.id, table.userId),
    index('idx_messages_conversation_created_at').on(table.conversationId, table.createdAt),
    check('chk_messages_role', sql`${table.role} IN ('USER', 'ASSISTANT')`),
  ],
);

export const messageSources = pgTable(
  'message_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    messageId: uuid('message_id').notNull(),
    chunkId: uuid('chunk_id').notNull(),
    userId: uuid('user_id').notNull(),
    sourceRank: integer('source_rank').notNull(),
    similarityScore: real('similarity_score'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.messageId, table.userId],
      foreignColumns: [messages.id, messages.userId],
      name: 'fk_message_sources_message_user',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.chunkId, table.userId],
      foreignColumns: [documentChunks.id, documentChunks.userId],
      name: 'fk_message_sources_chunk_user',
    }).onDelete('cascade'),
    unique('uq_message_sources_message_rank').on(table.messageId, table.sourceRank),
    index('idx_message_sources_message_id').on(table.messageId),
    index('idx_message_sources_chunk_id').on(table.chunkId),
  ],
);

export const documentDeletionJobs = pgTable(
  'document_deletion_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id').notNull(),
    userId: uuid('user_id').notNull(),
    status: varchar('status', { length: 20 }).$type<DeletionJobStatus>().notNull(),
    storageKeys: jsonb('storage_keys').$type<string[]>().default([]).notNull(),
    dbCleanedAt: timestamp('db_cleaned_at', { withTimezone: true }),
    storageCleanedAt: timestamp('storage_cleaned_at', { withTimezone: true }),
    attempts: integer('attempts').default(0).notNull(),
    lastError: text('last_error'),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_document_deletion_jobs_doc_user').on(table.documentId, table.userId),
    index('idx_document_deletion_jobs_status_retry').on(table.status, table.nextRetryAt),
    check(
      'chk_document_deletion_jobs_status',
      sql`${table.status} IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED')`,
    ),
  ],
);

export const schema = {
  users,
  sessions,
  documents,
  documentVersions,
  documentChunks,
  processingJobs,
  documentDeletionJobs,
  conversations,
  messages,
  messageSources,
};
