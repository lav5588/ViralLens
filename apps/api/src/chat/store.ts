import { randomUUID } from 'node:crypto';
import {
  conversations,
  documentChunks,
  documents,
  documentVersions,
  messages,
  messageSources,
  withTransaction,
  type Database,
} from '@virallens/db';
import type {
  Citation,
  ConversationMessagesResponse,
  ConversationSummary,
  ListConversationsResponse,
  Message,
} from '@virallens/shared';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { RetrievedChunk } from '../retrieval/index.js';
import { ConversationNotFoundError } from './errors.js';
import { buildCitationExcerpt } from './prompt.js';

export interface CreateConversationInput {
  userId: string;
  title?: string | null | undefined;
  selectedDocumentId: string | null;
  selectedVersionId: string | null;
}

export interface UpdateConversationSelectionInput {
  userId: string;
  conversationId: string;
  selectedDocumentId: string | null;
  selectedVersionId: string | null;
}

export interface AppendMessageExchangeInput {
  userId: string;
  conversationId: string;
  userContent: string;
  assistantContent: string;
  citedChunks: RetrievedChunk[];
  citationExcerptLength?: number;
}

export interface AppendMessageExchangeResult {
  conversation: ConversationSummary;
  userMessage: Message;
  assistantMessage: Message;
}

export interface ConversationStore {
  createConversation(input: CreateConversationInput): Promise<ConversationSummary>;
  listConversations(input: {
    userId: string;
    page: number;
    limit: number;
  }): Promise<ListConversationsResponse>;
  getConversation(input: {
    userId: string;
    conversationId: string;
  }): Promise<ConversationSummary | null>;
  updateConversationSelection(
    input: UpdateConversationSelectionInput,
  ): Promise<ConversationSummary | null>;
  getConversationMessages(input: {
    userId: string;
    conversationId: string;
  }): Promise<ConversationMessagesResponse | null>;
  appendMessageExchange(input: AppendMessageExchangeInput): Promise<AppendMessageExchangeResult>;
}

function toConversationSummary(row: typeof conversations.$inferSelect): ConversationSummary {
  return {
    id: row.id,
    title: row.title,
    selectedDocumentId: row.selectedDocumentId,
    selectedVersionId: row.selectedVersionId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function chunkToCitation(
  sourceId: string,
  chunk: RetrievedChunk,
  sourceRank: number,
  excerptLength: number,
): Citation {
  return {
    id: sourceId,
    chunkId: chunk.chunkId,
    documentId: chunk.documentId,
    documentTitle: chunk.documentTitle,
    documentVersionId: chunk.documentVersionId,
    versionNumber: chunk.versionNumber,
    pageStart: chunk.pageStart,
    pageEnd: chunk.pageEnd,
    sourceRank,
    similarityScore: chunk.similarityScore,
    excerpt: buildCitationExcerpt(chunk.content, excerptLength),
  };
}

/**
 * PostgreSQL-backed conversation and message store.
 */
export class PostgresConversationStore implements ConversationStore {
  constructor(
    private readonly getDb: () => Database,
    private readonly citationExcerptLength = 280,
  ) {}

  async createConversation(input: CreateConversationInput): Promise<ConversationSummary> {
    const db = this.getDb();
    const now = new Date();
    const [created] = await db
      .insert(conversations)
      .values({
        userId: input.userId,
        title: input.title ?? null,
        selectedDocumentId: input.selectedDocumentId,
        selectedVersionId: input.selectedVersionId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create conversation');
    }

    return toConversationSummary(created);
  }

  async listConversations(input: {
    userId: string;
    page: number;
    limit: number;
  }): Promise<ListConversationsResponse> {
    const db = this.getDb();
    const offset = (input.page - 1) * input.limit;

    const [totalRow] = await db
      .select({ total: count() })
      .from(conversations)
      .where(eq(conversations.userId, input.userId));

    const total = Number(totalRow?.total ?? 0);
    const rows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, input.userId))
      .orderBy(desc(conversations.updatedAt), desc(conversations.createdAt))
      .limit(input.limit)
      .offset(offset);

    return {
      items: rows.map(toConversationSummary),
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / input.limit),
      },
    };
  }

  async getConversation(input: {
    userId: string;
    conversationId: string;
  }): Promise<ConversationSummary | null> {
    const db = this.getDb();
    const [row] = await db
      .select()
      .from(conversations)
      .where(
        and(eq(conversations.id, input.conversationId), eq(conversations.userId, input.userId)),
      )
      .limit(1);

    return row ? toConversationSummary(row) : null;
  }

  async updateConversationSelection(
    input: UpdateConversationSelectionInput,
  ): Promise<ConversationSummary | null> {
    const db = this.getDb();
    const [updated] = await db
      .update(conversations)
      .set({
        selectedDocumentId: input.selectedDocumentId,
        selectedVersionId: input.selectedVersionId,
        updatedAt: new Date(),
      })
      .where(
        and(eq(conversations.id, input.conversationId), eq(conversations.userId, input.userId)),
      )
      .returning();

    return updated ? toConversationSummary(updated) : null;
  }

  async getConversationMessages(input: {
    userId: string;
    conversationId: string;
  }): Promise<ConversationMessagesResponse | null> {
    const db = this.getDb();
    const [convRow] = await db
      .select()
      .from(conversations)
      .where(
        and(eq(conversations.id, input.conversationId), eq(conversations.userId, input.userId)),
      )
      .limit(1);

    if (!convRow) {
      return null;
    }

    const messageRows = await db
      .select()
      .from(messages)
      .where(
        and(eq(messages.conversationId, input.conversationId), eq(messages.userId, input.userId)),
      )
      .orderBy(
        asc(messages.createdAt),
        sql`CASE WHEN ${messages.role} = 'USER' THEN 0 ELSE 1 END`,
        asc(messages.id),
      );

    if (messageRows.length === 0) {
      return {
        conversation: toConversationSummary(convRow),
        messages: [],
      };
    }

    const messageIds = messageRows.map((m) => m.id);
    const sourceRows = await db
      .select({
        id: messageSources.id,
        messageId: messageSources.messageId,
        chunkId: messageSources.chunkId,
        sourceRank: messageSources.sourceRank,
        similarityScore: messageSources.similarityScore,
        documentId: documentChunks.documentId,
        documentTitle: documents.title,
        documentVersionId: documentChunks.documentVersionId,
        versionNumber: documentVersions.versionNumber,
        pageStart: documentChunks.pageStart,
        pageEnd: documentChunks.pageEnd,
        content: documentChunks.content,
      })
      .from(messageSources)
      .innerJoin(
        documentChunks,
        and(
          eq(documentChunks.id, messageSources.chunkId),
          eq(documentChunks.userId, messageSources.userId),
        ),
      )
      .innerJoin(
        documents,
        and(
          eq(documents.id, documentChunks.documentId),
          eq(documents.userId, documentChunks.userId),
        ),
      )
      .innerJoin(
        documentVersions,
        and(
          eq(documentVersions.id, documentChunks.documentVersionId),
          eq(documentVersions.userId, documentChunks.userId),
        ),
      )
      .where(
        and(eq(messageSources.userId, input.userId), inArray(messageSources.messageId, messageIds)),
      )
      .orderBy(asc(messageSources.sourceRank));

    const citationsByMessageId = new Map<string, Citation[]>();
    for (const row of sourceRows) {
      const list = citationsByMessageId.get(row.messageId) ?? [];
      list.push({
        id: row.id,
        chunkId: row.chunkId,
        documentId: row.documentId,
        documentTitle: row.documentTitle,
        documentVersionId: row.documentVersionId,
        versionNumber: row.versionNumber,
        pageStart: row.pageStart,
        pageEnd: row.pageEnd,
        sourceRank: row.sourceRank,
        similarityScore: row.similarityScore,
        excerpt: buildCitationExcerpt(row.content, this.citationExcerptLength),
      });
      citationsByMessageId.set(row.messageId, list);
    }

    return {
      conversation: toConversationSummary(convRow),
      messages: messageRows.map((row) => ({
        id: row.id,
        conversationId: row.conversationId,
        role: row.role,
        content: row.content,
        citations: citationsByMessageId.get(row.id) ?? [],
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async appendMessageExchange(
    input: AppendMessageExchangeInput,
  ): Promise<AppendMessageExchangeResult> {
    const db = this.getDb();
    const excerptLength = input.citationExcerptLength ?? this.citationExcerptLength;

    return withTransaction(db, async (tx) => {
      const userTimestamp = new Date();
      const assistantTimestamp = new Date(userTimestamp.getTime() + 1);

      const [updatedConversation] = await tx
        .update(conversations)
        .set({ updatedAt: assistantTimestamp })
        .where(
          and(eq(conversations.id, input.conversationId), eq(conversations.userId, input.userId)),
        )
        .returning();

      if (!updatedConversation) {
        throw new ConversationNotFoundError();
      }

      const [userRow] = await tx
        .insert(messages)
        .values({
          conversationId: input.conversationId,
          userId: input.userId,
          role: 'USER',
          content: input.userContent,
          createdAt: userTimestamp,
        })
        .returning();

      const [assistantRow] = await tx
        .insert(messages)
        .values({
          conversationId: input.conversationId,
          userId: input.userId,
          role: 'ASSISTANT',
          content: input.assistantContent,
          createdAt: assistantTimestamp,
        })
        .returning();

      if (!userRow || !assistantRow) {
        throw new Error('Failed to persist conversation messages');
      }

      const citations: Citation[] = [];
      if (input.citedChunks.length > 0) {
        const sourceValues = input.citedChunks.map((chunk, index) => ({
          messageId: assistantRow.id,
          chunkId: chunk.chunkId,
          userId: input.userId,
          sourceRank: index + 1,
          similarityScore: chunk.similarityScore,
          createdAt: assistantTimestamp,
        }));

        const insertedSources = await tx.insert(messageSources).values(sourceValues).returning();

        for (let i = 0; i < input.citedChunks.length; i += 1) {
          const chunk = input.citedChunks[i]!;
          const inserted = insertedSources[i]!;
          citations.push(chunkToCitation(inserted.id, chunk, inserted.sourceRank, excerptLength));
        }
      }

      return {
        conversation: toConversationSummary(updatedConversation),
        userMessage: {
          id: userRow.id,
          conversationId: userRow.conversationId,
          role: userRow.role,
          content: userRow.content,
          citations: [],
          createdAt: userRow.createdAt.toISOString(),
        },
        assistantMessage: {
          id: assistantRow.id,
          conversationId: assistantRow.conversationId,
          role: assistantRow.role,
          content: assistantRow.content,
          citations,
          createdAt: assistantRow.createdAt.toISOString(),
        },
      };
    });
  }
}

interface StoredConversation {
  id: string;
  userId: string;
  title: string | null;
  selectedDocumentId: string | null;
  selectedVersionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * In-memory conversation store for isolated HTTP unit tests.
 */
export class InMemoryConversationStore implements ConversationStore {
  private readonly conversationsMap = new Map<string, StoredConversation>();
  private readonly messagesMap = new Map<string, Message[]>();

  constructor(private readonly citationExcerptLength = 280) {}

  async createConversation(input: CreateConversationInput): Promise<ConversationSummary> {
    const now = new Date();
    const conv: StoredConversation = {
      id: randomUUID(),
      userId: input.userId,
      title: input.title ?? null,
      selectedDocumentId: input.selectedDocumentId,
      selectedVersionId: input.selectedVersionId,
      createdAt: now,
      updatedAt: now,
    };
    this.conversationsMap.set(conv.id, conv);
    this.messagesMap.set(conv.id, []);
    return {
      id: conv.id,
      title: conv.title,
      selectedDocumentId: conv.selectedDocumentId,
      selectedVersionId: conv.selectedVersionId,
      createdAt: conv.createdAt.toISOString(),
      updatedAt: conv.updatedAt.toISOString(),
    };
  }

  async listConversations(input: {
    userId: string;
    page: number;
    limit: number;
  }): Promise<ListConversationsResponse> {
    const owned = [...this.conversationsMap.values()]
      .filter((c) => c.userId === input.userId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const total = owned.length;
    const start = (input.page - 1) * input.limit;
    const pageItems = owned.slice(start, start + input.limit).map((conv) => ({
      id: conv.id,
      title: conv.title,
      selectedDocumentId: conv.selectedDocumentId,
      selectedVersionId: conv.selectedVersionId,
      createdAt: conv.createdAt.toISOString(),
      updatedAt: conv.updatedAt.toISOString(),
    }));

    return {
      items: pageItems,
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / input.limit),
      },
    };
  }

  async getConversation(input: {
    userId: string;
    conversationId: string;
  }): Promise<ConversationSummary | null> {
    const conv = this.conversationsMap.get(input.conversationId);
    if (!conv || conv.userId !== input.userId) {
      return null;
    }
    return {
      id: conv.id,
      title: conv.title,
      selectedDocumentId: conv.selectedDocumentId,
      selectedVersionId: conv.selectedVersionId,
      createdAt: conv.createdAt.toISOString(),
      updatedAt: conv.updatedAt.toISOString(),
    };
  }

  async updateConversationSelection(
    input: UpdateConversationSelectionInput,
  ): Promise<ConversationSummary | null> {
    const conv = this.conversationsMap.get(input.conversationId);
    if (!conv || conv.userId !== input.userId) {
      return null;
    }
    conv.selectedDocumentId = input.selectedDocumentId;
    conv.selectedVersionId = input.selectedVersionId;
    conv.updatedAt = new Date();
    return {
      id: conv.id,
      title: conv.title,
      selectedDocumentId: conv.selectedDocumentId,
      selectedVersionId: conv.selectedVersionId,
      createdAt: conv.createdAt.toISOString(),
      updatedAt: conv.updatedAt.toISOString(),
    };
  }

  async getConversationMessages(input: {
    userId: string;
    conversationId: string;
  }): Promise<ConversationMessagesResponse | null> {
    const conv = this.conversationsMap.get(input.conversationId);
    if (!conv || conv.userId !== input.userId) {
      return null;
    }
    return {
      conversation: {
        id: conv.id,
        title: conv.title,
        selectedDocumentId: conv.selectedDocumentId,
        selectedVersionId: conv.selectedVersionId,
        createdAt: conv.createdAt.toISOString(),
        updatedAt: conv.updatedAt.toISOString(),
      },
      messages: [...(this.messagesMap.get(conv.id) ?? [])],
    };
  }

  async appendMessageExchange(
    input: AppendMessageExchangeInput,
  ): Promise<AppendMessageExchangeResult> {
    const conv = this.conversationsMap.get(input.conversationId);
    if (!conv || conv.userId !== input.userId) {
      throw new ConversationNotFoundError();
    }

    const excerptLength = input.citationExcerptLength ?? this.citationExcerptLength;
    const userTime = new Date();
    const assistantTime = new Date(userTime.getTime() + 1);
    conv.updatedAt = assistantTime;

    const userMessage: Message = {
      id: randomUUID(),
      conversationId: conv.id,
      role: 'USER',
      content: input.userContent,
      citations: [],
      createdAt: userTime.toISOString(),
    };

    const citations = input.citedChunks.map((chunk, index) =>
      chunkToCitation(randomUUID(), chunk, index + 1, excerptLength),
    );

    const assistantMessage: Message = {
      id: randomUUID(),
      conversationId: conv.id,
      role: 'ASSISTANT',
      content: input.assistantContent,
      citations,
      createdAt: assistantTime.toISOString(),
    };

    const list = this.messagesMap.get(conv.id) ?? [];
    list.push(userMessage, assistantMessage);
    this.messagesMap.set(conv.id, list);

    return {
      conversation: {
        id: conv.id,
        title: conv.title,
        selectedDocumentId: conv.selectedDocumentId,
        selectedVersionId: conv.selectedVersionId,
        createdAt: conv.createdAt.toISOString(),
        updatedAt: conv.updatedAt.toISOString(),
      },
      userMessage,
      assistantMessage,
    };
  }
}
