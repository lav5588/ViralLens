import { z } from 'zod';

/**
 * Canonical UUID string validator used for all entity identifiers.
 */
export const uuidSchema = z.string().uuid('Must be a valid UUID');
export type Uuid = z.infer<typeof uuidSchema>;

/**
 * ISO-8601 timestamp string validator (UTC or offset-aware).
 */
export const isoTimestampSchema = z.string().datetime({ offset: true });
export type IsoTimestamp = z.infer<typeof isoTimestampSchema>;

/**
 * Standard route parameter schemas for resource IDs.
 */
export const idParamSchema = z.object({
  id: uuidSchema,
});
export type IdParam = z.infer<typeof idParamSchema>;

export const documentIdParamSchema = z.object({
  documentId: uuidSchema,
});
export type DocumentIdParam = z.infer<typeof documentIdParamSchema>;

export const versionIdParamSchema = z.object({
  versionId: uuidSchema,
});
export type VersionIdParam = z.infer<typeof versionIdParamSchema>;

export const conversationIdParamSchema = z.object({
  conversationId: uuidSchema,
});
export type ConversationIdParam = z.infer<typeof conversationIdParamSchema>;

export const documentVersionParamsSchema = z.object({
  documentId: uuidSchema,
  versionId: uuidSchema,
});
export type DocumentVersionParams = z.infer<typeof documentVersionParamsSchema>;

export const DEFAULT_PAGE_NUMBER = 1;
export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

/**
 * Coerces query-string or numeric pagination inputs while rejecting non-integer or out-of-range values.
 */
export const paginationQuerySchema = z.object({
  page: z.coerce
    .number()
    .int('page must be an integer')
    .min(1, 'page must be at least 1')
    .default(DEFAULT_PAGE_NUMBER),
  limit: z.coerce
    .number()
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(MAX_PAGE_LIMIT, `limit must be at most ${String(MAX_PAGE_LIMIT)}`)
    .default(DEFAULT_PAGE_LIMIT),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const paginatedMetaSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1).max(MAX_PAGE_LIMIT),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(0),
});
export type PaginatedMeta = z.infer<typeof paginatedMetaSchema>;

/**
 * Builds a paginated list response schema for any item schema.
 */
export function createPaginatedResponseSchema<TItem extends z.ZodTypeAny>(itemSchema: TItem) {
  return z.object({
    items: z.array(itemSchema),
    meta: paginatedMetaSchema,
  });
}

export interface PaginatedResponse<TItem> {
  items: TItem[];
  meta: PaginatedMeta;
}
