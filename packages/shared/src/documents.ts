import { z } from 'zod';
import {
  createPaginatedResponseSchema,
  isoTimestampSchema,
  paginationQuerySchema,
  uuidSchema,
} from './common.js';

export const VERSION_STATUSES = ['UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
export const versionStatusSchema = z.enum(VERSION_STATUSES);
export type VersionStatus = z.infer<typeof versionStatusSchema>;

export const JOB_STATUSES = ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;
export const jobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof jobStatusSchema>;

export const DELETION_JOB_STATUSES = ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED'] as const;
export const deletionJobStatusSchema = z.enum(DELETION_JOB_STATUSES);
export type DeletionJobStatus = z.infer<typeof deletionJobStatusSchema>;

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;
export const allowedDocumentMimeTypeSchema = z.enum(ALLOWED_DOCUMENT_MIME_TYPES);
export type AllowedDocumentMimeType = z.infer<typeof allowedDocumentMimeTypeSchema>;

export const ALLOWED_DOCUMENT_EXTENSIONS = ['.pdf', '.txt', '.doc', '.docx'] as const;

export const MAX_DOCUMENT_TITLE_LENGTH = 255;
export const MAX_DOCUMENT_FILENAME_LENGTH = 512;
export const MAX_DOCUMENT_CHECKSUM_LENGTH = 128;
export const MAX_DOCUMENT_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MiB

export const documentTitleSchema = z
  .string()
  .trim()
  .min(1, 'Document title cannot be empty')
  .max(
    MAX_DOCUMENT_TITLE_LENGTH,
    `Document title must be at most ${String(MAX_DOCUMENT_TITLE_LENGTH)} characters`,
  );

/**
 * Metadata validated when creating a document or uploading a new document version.
 */
export const documentUploadMetadataSchema = z.object({
  title: documentTitleSchema.optional(),
  originalFilename: z
    .string()
    .trim()
    .min(1, 'Original filename is required')
    .max(
      MAX_DOCUMENT_FILENAME_LENGTH,
      `Original filename must be at most ${String(MAX_DOCUMENT_FILENAME_LENGTH)} characters`,
    ),
  mimeType: allowedDocumentMimeTypeSchema,
  fileSizeBytes: z
    .number()
    .int('File size must be an integer')
    .positive('File size must be greater than 0')
    .max(
      MAX_DOCUMENT_FILE_SIZE_BYTES,
      `File size must be at most ${String(MAX_DOCUMENT_FILE_SIZE_BYTES)} bytes`,
    ),
  checksum: z
    .string()
    .trim()
    .min(1, 'Checksum cannot be empty')
    .max(
      MAX_DOCUMENT_CHECKSUM_LENGTH,
      `Checksum must be at most ${String(MAX_DOCUMENT_CHECKSUM_LENGTH)} characters`,
    )
    .optional(),
});
export type DocumentUploadMetadata = z.infer<typeof documentUploadMetadataSchema>;

export const documentVersionSchema = z.object({
  id: uuidSchema,
  documentId: uuidSchema,
  versionNumber: z.number().int().positive(),
  originalFilename: z.string().min(1),
  mimeType: z.string().min(1),
  fileSizeBytes: z.number().int().nonnegative(),
  checksum: z.string().nullable(),
  pageCount: z.number().int().positive().nullable(),
  status: versionStatusSchema,
  errorMessage: z.string().nullable(),
  createdAt: isoTimestampSchema,
  processedAt: isoTimestampSchema.nullable(),
});
export type DocumentVersion = z.infer<typeof documentVersionSchema>;

export const documentSummarySchema = z.object({
  id: uuidSchema,
  title: z.string().min(1),
  currentVersionId: uuidSchema.nullable(),
  currentVersion: documentVersionSchema.nullable(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});
export type DocumentSummary = z.infer<typeof documentSummarySchema>;

export const documentDetailSchema = z.object({
  id: uuidSchema,
  title: z.string().min(1),
  currentVersionId: uuidSchema.nullable(),
  versions: z.array(documentVersionSchema),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});
export type DocumentDetail = z.infer<typeof documentDetailSchema>;

export const processingJobSchema = z.object({
  id: uuidSchema,
  documentVersionId: uuidSchema,
  status: jobStatusSchema,
  attempts: z.number().int().nonnegative(),
  errorMessage: z.string().nullable(),
  startedAt: isoTimestampSchema.nullable(),
  completedAt: isoTimestampSchema.nullable(),
  createdAt: isoTimestampSchema,
});
export type ProcessingJob = z.infer<typeof processingJobSchema>;

export const versionStatusResponseSchema = z.object({
  versionId: uuidSchema,
  documentId: uuidSchema,
  versionNumber: z.number().int().positive(),
  status: versionStatusSchema,
  pageCount: z.number().int().positive().nullable(),
  errorMessage: z.string().nullable(),
  processedAt: isoTimestampSchema.nullable(),
  job: processingJobSchema.nullable(),
});
export type VersionStatusResponse = z.infer<typeof versionStatusResponseSchema>;

export const deleteDocumentResponseSchema = z.object({
  documentId: uuidSchema,
  deleted: z.boolean(),
  storageObjectsPendingCleanup: z.boolean(),
  status: deletionJobStatusSchema,
  attempts: z.number().int().nonnegative(),
  lastError: z.string().nullable(),
  completedAt: isoTimestampSchema.nullable(),
});
export type DeleteDocumentResponse = z.infer<typeof deleteDocumentResponseSchema>;

export const listDocumentsQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(200).optional(),
});
export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;

export const listDocumentsResponseSchema = createPaginatedResponseSchema(documentSummarySchema);
export type ListDocumentsResponse = z.infer<typeof listDocumentsResponseSchema>;

export const listDocumentVersionsResponseSchema =
  createPaginatedResponseSchema(documentVersionSchema);
export type ListDocumentVersionsResponse = z.infer<typeof listDocumentVersionsResponseSchema>;

export const documentUploadResponseSchema = z.object({
  document: documentSummarySchema,
  version: documentVersionSchema,
  job: processingJobSchema,
});
export type DocumentUploadResponse = z.infer<typeof documentUploadResponseSchema>;

export const updateDocumentRequestSchema = z.object({
  title: documentTitleSchema,
});
export type UpdateDocumentRequest = z.infer<typeof updateDocumentRequestSchema>;

export const deleteVersionResponseSchema = z.object({
  documentId: uuidSchema,
  versionId: uuidSchema,
  deleted: z.boolean(),
  currentVersionId: uuidSchema.nullable(),
});
export type DeleteVersionResponse = z.infer<typeof deleteVersionResponseSchema>;
