import { z } from 'zod';
import {
  createPaginatedResponseSchema,
  isoTimestampSchema,
  paginationQuerySchema,
  uuidSchema,
} from './common.js';

export const MESSAGE_ROLES = ['USER', 'ASSISTANT'] as const;
export const messageRoleSchema = z.enum(MESSAGE_ROLES);
export type MessageRole = z.infer<typeof messageRoleSchema>;

export const CHAT_SCOPE_MODES = ['ALL_LATEST', 'DOCUMENT_LATEST', 'DOCUMENT_VERSION'] as const;
export const chatScopeModeSchema = z.enum(CHAT_SCOPE_MODES);
export type ChatScopeMode = z.infer<typeof chatScopeModeSchema>;

export const MAX_CONVERSATION_TITLE_LENGTH = 255;
export const MAX_MESSAGE_CONTENT_LENGTH = 8000;

interface ScopeSelectionFields {
  documentId?: string | null | undefined;
  documentIds?: string[] | null | undefined;
  versionId?: string | null | undefined;
}

/**
 * Enforces the product scope invariant: selecting a version without a single document is invalid.
 */
function validateScopeSelection(value: ScopeSelectionFields, ctx: z.RefinementCtx): void {
  const hasVersion = value.versionId !== undefined && value.versionId !== null;
  const hasSingleDocument = value.documentId !== undefined && value.documentId !== null;
  const multiDocCount = Array.isArray(value.documentIds) ? value.documentIds.length : 0;
  if (hasVersion && multiDocCount > 1) {
    ctx.addIssue({
      code: 'custom',
      path: ['versionId'],
      message: 'versionId cannot be specified when multiple documents are selected',
    });
    return;
  }
  if (hasVersion && !hasSingleDocument && multiDocCount !== 1) {
    ctx.addIssue({
      code: 'custom',
      path: ['versionId'],
      message: 'versionId cannot be specified without documentId',
    });
  }
}

/**
 * Request contract for selecting retrieval scope (all-latest, document-latest, or exact document-version).
 */
export const chatScopeSelectionSchema = z
  .object({
    documentId: uuidSchema.nullable().optional(),
    versionId: uuidSchema.nullable().optional(),
  })
  .superRefine(validateScopeSelection);
export type ChatScopeSelection = z.infer<typeof chatScopeSelectionSchema>;

/**
 * Discriminated union representing the resolved retrieval scope.
 */
export const resolvedChatScopeSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('ALL_LATEST'),
  }),
  z.object({
    mode: z.literal('DOCUMENT_LATEST'),
    documentId: uuidSchema,
  }),
  z.object({
    mode: z.literal('DOCUMENT_VERSION'),
    documentId: uuidSchema,
    versionId: uuidSchema,
  }),
]);
export type ResolvedChatScope = z.infer<typeof resolvedChatScopeSchema>;

/**
 * Validates a scope selection payload and resolves it into a discriminated scope mode.
 */
export function resolveChatScope(selection: ChatScopeSelection): ResolvedChatScope {
  const parsed = chatScopeSelectionSchema.parse(selection);

  if (!parsed.documentId) {
    return { mode: 'ALL_LATEST' };
  }

  if (!parsed.versionId) {
    return {
      mode: 'DOCUMENT_LATEST',
      documentId: parsed.documentId,
    };
  }

  return {
    mode: 'DOCUMENT_VERSION',
    documentId: parsed.documentId,
    versionId: parsed.versionId,
  };
}

export const createConversationRequestSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Conversation title cannot be empty')
      .max(
        MAX_CONVERSATION_TITLE_LENGTH,
        `Conversation title must be at most ${String(MAX_CONVERSATION_TITLE_LENGTH)} characters`,
      )
      .optional(),
    documentId: uuidSchema.nullable().optional(),
    versionId: uuidSchema.nullable().optional(),
  })
  .superRefine(validateScopeSelection);
export type CreateConversationRequest = z.infer<typeof createConversationRequestSchema>;

export const updateConversationSelectionRequestSchema = chatScopeSelectionSchema;
export type UpdateConversationSelectionRequest = z.infer<
  typeof updateConversationSelectionRequestSchema
>;

export const updateConversationRequestSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Conversation title cannot be empty')
    .max(
      MAX_CONVERSATION_TITLE_LENGTH,
      `Conversation title must be at most ${String(MAX_CONVERSATION_TITLE_LENGTH)} characters`,
    ),
});
export type UpdateConversationRequest = z.infer<typeof updateConversationRequestSchema>;

export const deleteConversationResponseSchema = z.object({
  conversationId: uuidSchema,
  deleted: z.boolean(),
});
export type DeleteConversationResponse = z.infer<typeof deleteConversationResponseSchema>;

export const messageContentSchema = z
  .string()
  .trim()
  .min(1, 'Message content is required')
  .max(
    MAX_MESSAGE_CONTENT_LENGTH,
    `Message content must be at most ${String(MAX_MESSAGE_CONTENT_LENGTH)} characters`,
  );

export const documentTargetSchema = z.object({
  documentId: uuidSchema,
  versionId: uuidSchema.nullable().optional(),
});
export type DocumentTarget = z.infer<typeof documentTargetSchema>;

export const sendMessageRequestSchema = z
  .object({
    content: messageContentSchema,
    documentId: uuidSchema.nullable().optional(),
    documentIds: z.array(uuidSchema).max(50).nullable().optional(),
    documentTargets: z.array(documentTargetSchema).max(50).nullable().optional(),
    versionId: uuidSchema.nullable().optional(),
  })
  .superRefine(validateScopeSelection);
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;

export const citationSchema = z.object({
  id: uuidSchema,
  chunkId: uuidSchema,
  documentId: uuidSchema,
  documentTitle: z.string().min(1),
  documentVersionId: uuidSchema,
  versionNumber: z.number().int().positive(),
  pageStart: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
  sourceRank: z.number().int().positive(),
  similarityScore: z.number().min(0).max(1).nullable(),
  excerpt: z.string().min(1),
});
export type Citation = z.infer<typeof citationSchema>;

export const scopedDocumentInfoSchema = z.object({
  documentId: uuidSchema,
  documentTitle: z.string().min(1),
  versionId: uuidSchema.nullable().optional(),
  versionNumber: z.number().int().positive().nullable().optional(),
});
export type ScopedDocumentInfo = z.infer<typeof scopedDocumentInfoSchema>;

export const messageSchema = z.object({
  id: uuidSchema,
  conversationId: uuidSchema,
  role: messageRoleSchema,
  content: z.string(),
  citations: z.array(citationSchema),
  scopedDocuments: z.array(scopedDocumentInfoSchema).optional(),
  createdAt: isoTimestampSchema,
});
export type Message = z.infer<typeof messageSchema>;

export const conversationSummarySchema = z.object({
  id: uuidSchema,
  title: z.string().nullable(),
  selectedDocumentId: uuidSchema.nullable(),
  selectedVersionId: uuidSchema.nullable(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const listConversationsQuerySchema = paginationQuerySchema;
export type ListConversationsQuery = z.infer<typeof listConversationsQuerySchema>;

export const listConversationsResponseSchema =
  createPaginatedResponseSchema(conversationSummarySchema);
export type ListConversationsResponse = z.infer<typeof listConversationsResponseSchema>;

export const conversationMessagesResponseSchema = z.object({
  conversation: conversationSummarySchema,
  messages: z.array(messageSchema),
});
export type ConversationMessagesResponse = z.infer<typeof conversationMessagesResponseSchema>;

export const sendMessageResponseSchema = z.object({
  conversation: conversationSummarySchema,
  userMessage: messageSchema,
  assistantMessage: messageSchema,
  insufficientEvidence: z.boolean(),
});
export type SendMessageResponse = z.infer<typeof sendMessageResponseSchema>;

export const sourceChunkSchema = z.object({
  id: uuidSchema,
  chunkIndex: z.number().int().nonnegative(),
  content: z.string(),
  pageStart: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
});
export type SourceChunk = z.infer<typeof sourceChunkSchema>;

export const versionSourceResponseSchema = z.object({
  versionId: uuidSchema,
  documentId: uuidSchema,
  documentTitle: z.string(),
  versionNumber: z.number().int().positive(),
  originalFilename: z.string(),
  pageCount: z.number().int().positive().nullable(),
  chunks: z.array(sourceChunkSchema),
});
export type VersionSourceResponse = z.infer<typeof versionSourceResponseSchema>;
