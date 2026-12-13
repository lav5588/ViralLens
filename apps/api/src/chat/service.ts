import { documents, documentVersions, type Database } from '@virallens/db';
import type {
  ConversationMessagesResponse,
  ConversationSummary,
  ListConversationsResponse,
  SendMessageResponse,
} from '@virallens/shared';
import { and, eq, isNull } from 'drizzle-orm';
import {
  resolveAndValidateRetrievalScope,
  type RetrievalScopeLookup,
  type RetrievalService,
  type ValidatedRetrievalScope,
} from '../retrieval/index.js';
import { resolveChatConfig, type ChatConfig, type ChatConfigOverrides } from './config.js';
import { ConversationNotFoundError } from './errors.js';
import {
  buildGroundedChatPrompt,
  DEFAULT_INSUFFICIENT_EVIDENCE_ANSWER,
  parseAndValidateChatModelOutput,
} from './prompt.js';
import type { ChatHistoryTurn, ChatModelProvider, QueryEmbeddingProvider } from './provider.js';
import type { ConversationStore } from './store.js';

export interface ChatServiceDependencies {
  conversationStore: ConversationStore;
  retrievalService: RetrievalService;
  queryEmbeddingProvider: QueryEmbeddingProvider;
  chatModelProvider: ChatModelProvider;
  scopeLookup?: RetrievalScopeLookup;
  getDb?: () => Database;
  config?: ChatConfigOverrides;
}

/**
 * Creates a PostgreSQL-backed scope lookup matching the retrieval module's ownership and readiness checks.
 */
export function createPostgresChatScopeLookup(getDb: () => Database): RetrievalScopeLookup {
  return {
    async findDocumentForUser({ userId, documentId }) {
      const db = getDb();
      const [doc] = await db
        .select({
          id: documents.id,
          currentVersionId: documents.currentVersionId,
        })
        .from(documents)
        .where(
          and(
            eq(documents.id, documentId),
            eq(documents.userId, userId),
            isNull(documents.deletedAt),
          ),
        )
        .limit(1);

      return doc ?? null;
    },
    async findVersionForUser({ userId, documentId, versionId }) {
      const db = getDb();
      const [version] = await db
        .select({
          id: documentVersions.id,
          documentId: documentVersions.documentId,
          status: documentVersions.status,
        })
        .from(documentVersions)
        .innerJoin(
          documents,
          and(
            eq(documents.id, documentVersions.documentId),
            eq(documents.userId, userId),
            isNull(documents.deletedAt),
          ),
        )
        .where(
          and(
            eq(documentVersions.id, versionId),
            eq(documentVersions.documentId, documentId),
            eq(documentVersions.userId, userId),
          ),
        )
        .limit(1);

      return version ?? null;
    },
  };
}

/**
 * Orchestrates conversation lifecycle, scope validation, query embedding,
 * scoped evidence retrieval, grounded LLM prompting, citation validation, and persistence.
 */
export class ChatService {
  private readonly conversationStore: ConversationStore;
  private readonly retrievalService: RetrievalService;
  private readonly queryEmbeddingProvider: QueryEmbeddingProvider;
  private readonly chatModelProvider: ChatModelProvider;
  private readonly scopeLookup: RetrievalScopeLookup;
  private readonly config: ChatConfig;

  constructor(deps: ChatServiceDependencies) {
    this.conversationStore = deps.conversationStore;
    this.retrievalService = deps.retrievalService;
    this.queryEmbeddingProvider = deps.queryEmbeddingProvider;
    this.chatModelProvider = deps.chatModelProvider;
    this.config = resolveChatConfig(deps.config);

    if (deps.scopeLookup) {
      this.scopeLookup = deps.scopeLookup;
    } else if (deps.getDb) {
      this.scopeLookup = createPostgresChatScopeLookup(deps.getDb);
    } else {
      throw new Error('ChatService requires either scopeLookup or getDb');
    }
  }

  async validateScope(input: {
    userId: string;
    documentId?: string | null | undefined;
    documentIds?: string[] | null | undefined;
    documentTargets?:
      Array<{ documentId: string; versionId?: string | null | undefined }> | null | undefined;
    versionId?: string | null | undefined;
  }): Promise<ValidatedRetrievalScope> {
    return resolveAndValidateRetrievalScope(this.scopeLookup, input);
  }

  async createConversation(input: {
    userId: string;
    title?: string | null | undefined;
    documentId?: string | null | undefined;
    versionId?: string | null | undefined;
  }): Promise<ConversationSummary> {
    const selectedDocumentId = input.documentId ?? null;
    const selectedVersionId = input.versionId ?? null;

    await this.validateScope({
      userId: input.userId,
      documentId: selectedDocumentId,
      versionId: selectedVersionId,
    });

    return this.conversationStore.createConversation({
      userId: input.userId,
      title: input.title ?? null,
      selectedDocumentId,
      selectedVersionId,
    });
  }

  async listConversations(input: {
    userId: string;
    page: number;
    limit: number;
  }): Promise<ListConversationsResponse> {
    return this.conversationStore.listConversations(input);
  }

  async getConversationMessages(input: {
    userId: string;
    conversationId: string;
  }): Promise<ConversationMessagesResponse | null> {
    return this.conversationStore.getConversationMessages(input);
  }

  async updateConversationSelection(input: {
    userId: string;
    conversationId: string;
    documentId?: string | null | undefined;
    versionId?: string | null | undefined;
  }): Promise<ConversationSummary> {
    const existing = await this.conversationStore.getConversation({
      userId: input.userId,
      conversationId: input.conversationId,
    });
    if (!existing) {
      throw new ConversationNotFoundError();
    }

    const selectedDocumentId = input.documentId ?? null;
    const selectedVersionId = input.versionId ?? null;

    await this.validateScope({
      userId: input.userId,
      documentId: selectedDocumentId,
      versionId: selectedVersionId,
    });

    const updated = await this.conversationStore.updateConversationSelection({
      userId: input.userId,
      conversationId: input.conversationId,
      selectedDocumentId,
      selectedVersionId,
    });
    if (!updated) {
      throw new ConversationNotFoundError();
    }

    return updated;
  }

  async renameConversation(input: {
    userId: string;
    conversationId: string;
    title: string;
  }): Promise<ConversationSummary> {
    const updated = await this.conversationStore.updateConversationTitle(input);
    if (!updated) {
      throw new ConversationNotFoundError();
    }
    return updated;
  }

  async deleteConversation(input: {
    userId: string;
    conversationId: string;
  }): Promise<{ conversationId: string; deleted: boolean }> {
    const deleted = await this.conversationStore.deleteConversation(input);
    if (!deleted) {
      throw new ConversationNotFoundError();
    }
    return { conversationId: input.conversationId, deleted: true };
  }

  async sendMessage(input: {
    userId: string;
    conversationId: string;
    content: string;
    documentId?: string | null | undefined;
    documentIds?: string[] | null | undefined;
    documentTargets?:
      Array<{ documentId: string; versionId?: string | null | undefined }> | null | undefined;
    versionId?: string | null | undefined;
  }): Promise<SendMessageResponse> {
    const existing = await this.conversationStore.getConversationMessages({
      userId: input.userId,
      conversationId: input.conversationId,
    });
    if (!existing) {
      throw new ConversationNotFoundError();
    }

    const hasTargetsScope =
      Array.isArray(input.documentTargets) && input.documentTargets.length > 0;
    const hasMultiDocScope = Array.isArray(input.documentIds) && input.documentIds.length > 0;
    const hasExplicitScope =
      hasTargetsScope ||
      hasMultiDocScope ||
      input.documentId !== undefined ||
      input.versionId !== undefined;
    const effectiveDocumentTargets = hasTargetsScope ? input.documentTargets : undefined;
    const effectiveDocumentIds =
      !hasTargetsScope && hasMultiDocScope ? input.documentIds : undefined;
    const effectiveDocumentId = hasExplicitScope
      ? (input.documentId ?? null)
      : existing.conversation.selectedDocumentId;
    const effectiveVersionId = hasExplicitScope
      ? (input.versionId ?? null)
      : existing.conversation.selectedVersionId;

    const validatedScope = await this.validateScope({
      userId: input.userId,
      documentId: effectiveDocumentId,
      documentIds: effectiveDocumentIds,
      documentTargets: effectiveDocumentTargets,
      versionId: effectiveVersionId,
    });

    const scopedDocuments = this.conversationStore.resolveScopedDocumentsInfo
      ? await this.conversationStore.resolveScopedDocumentsInfo({
          userId: input.userId,
          scope: validatedScope,
        })
      : undefined;

    const queryEmbedding = await this.queryEmbeddingProvider.embedQuery(input.content);

    const retrieval = await this.retrievalService.retrieve({
      userId: input.userId,
      queryEmbedding,
      documentId: effectiveDocumentId,
      documentIds: effectiveDocumentIds,
      documentTargets: effectiveDocumentTargets,
      versionId: effectiveVersionId,
    });

    if (retrieval.insufficientEvidence || retrieval.chunks.length === 0) {
      const persisted = await this.conversationStore.appendMessageExchange({
        userId: input.userId,
        conversationId: input.conversationId,
        userContent: input.content,
        assistantContent: DEFAULT_INSUFFICIENT_EVIDENCE_ANSWER,
        citedChunks: [],
        scopedDocuments,
        citationExcerptLength: this.config.citationExcerptLength,
      });

      return {
        conversation: persisted.conversation,
        userMessage: persisted.userMessage,
        assistantMessage: persisted.assistantMessage,
        insufficientEvidence: true,
      };
    }

    const history: ChatHistoryTurn[] = existing.messages.map((msg) => ({
      role: msg.role,
      content: msg.content,
    }));

    const prompt = buildGroundedChatPrompt({
      question: input.content,
      chunks: retrieval.chunks,
      history,
      maxHistoryMessages: this.config.maxHistoryMessages,
    });

    const completion = await this.chatModelProvider.complete(prompt);
    const validated = parseAndValidateChatModelOutput(completion.rawText, retrieval.chunks);

    const persisted = await this.conversationStore.appendMessageExchange({
      userId: input.userId,
      conversationId: input.conversationId,
      userContent: input.content,
      assistantContent: validated.answer,
      citedChunks: validated.citedChunks,
      scopedDocuments,
      citationExcerptLength: this.config.citationExcerptLength,
    });

    return {
      conversation: persisted.conversation,
      userMessage: persisted.userMessage,
      assistantMessage: persisted.assistantMessage,
      insufficientEvidence: validated.insufficientEvidence,
    };
  }
}
