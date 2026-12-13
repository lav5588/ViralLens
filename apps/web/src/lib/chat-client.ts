import {
  conversationMessagesResponseSchema,
  conversationSummarySchema,
  deleteConversationResponseSchema,
  listConversationsResponseSchema,
  sendMessageResponseSchema,
  versionSourceResponseSchema,
  type ChatScopeSelection,
  type ConversationMessagesResponse,
  type ConversationSummary,
  type CreateConversationRequest,
  type DeleteConversationResponse,
  type ListConversationsResponse,
  type SendMessageRequest,
  type SendMessageResponse,
  type UpdateConversationRequest,
  type VersionSourceResponse,
} from '@virallens/shared';
import {
  getCsrfHeaders,
  parseErrorResponse,
  parseJsonWithSchema,
  performRequest,
  type ApiClientOptions,
} from './api-client';
import type { PaginationParams } from './documents-client';

function buildPaginationQuery(params?: PaginationParams): string {
  if (!params) {
    return '';
  }
  const search = new URLSearchParams();
  if (params.page !== undefined) {
    search.set('page', String(params.page));
  }
  if (params.limit !== undefined) {
    search.set('limit', String(params.limit));
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

export async function listConversations(
  params?: PaginationParams,
  options: ApiClientOptions = {},
): Promise<ListConversationsResponse> {
  const response = await performRequest(
    `/api/conversations${buildPaginationQuery(params)}`,
    { method: 'GET' },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(
    listConversationsResponseSchema,
    await response.json(),
    response.status,
  );
}

export async function createConversation(
  input: CreateConversationRequest = {},
  options: ApiClientOptions = {},
): Promise<ConversationSummary> {
  const response = await performRequest(
    '/api/conversations',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getCsrfHeaders(options.cookieHeader),
      },
      body: JSON.stringify(input),
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(conversationSummarySchema, await response.json(), response.status);
}

export async function getConversationMessages(
  conversationId: string,
  options: ApiClientOptions = {},
): Promise<ConversationMessagesResponse> {
  const response = await performRequest(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { method: 'GET' },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(
    conversationMessagesResponseSchema,
    await response.json(),
    response.status,
  );
}

export async function updateConversationSelection(
  conversationId: string,
  selection: ChatScopeSelection,
  options: ApiClientOptions = {},
): Promise<ConversationSummary> {
  const response = await performRequest(
    `/api/conversations/${encodeURIComponent(conversationId)}/selection`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getCsrfHeaders(options.cookieHeader),
      },
      body: JSON.stringify({
        documentId: selection.documentId ?? null,
        versionId: selection.documentId ? (selection.versionId ?? null) : null,
      }),
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(conversationSummarySchema, await response.json(), response.status);
}

export async function sendChatMessage(
  conversationId: string,
  input: SendMessageRequest,
  options: ApiClientOptions = {},
): Promise<SendMessageResponse> {
  const response = await performRequest(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getCsrfHeaders(options.cookieHeader),
      },
      body: JSON.stringify({
        content: input.content,
        documentId: input.documentId ?? null,
        ...(input.documentIds && input.documentIds.length > 0
          ? { documentIds: input.documentIds }
          : {}),
        ...(input.documentTargets && input.documentTargets.length > 0
          ? { documentTargets: input.documentTargets }
          : {}),
        versionId: input.documentId ? (input.versionId ?? null) : null,
      }),
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(sendMessageResponseSchema, await response.json(), response.status);
}

export async function renameConversation(
  conversationId: string,
  input: UpdateConversationRequest,
  options: ApiClientOptions = {},
): Promise<ConversationSummary> {
  const response = await performRequest(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getCsrfHeaders(options.cookieHeader),
      },
      body: JSON.stringify({ title: input.title }),
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(conversationSummarySchema, await response.json(), response.status);
}

export async function deleteConversation(
  conversationId: string,
  options: ApiClientOptions = {},
): Promise<DeleteConversationResponse> {
  const response = await performRequest(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: 'DELETE',
      headers: {
        ...getCsrfHeaders(options.cookieHeader),
      },
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(
    deleteConversationResponseSchema,
    await response.json(),
    response.status,
  );
}

export async function getVersionSource(
  versionId: string,
  options: ApiClientOptions = {},
): Promise<VersionSourceResponse> {
  const response = await performRequest(
    `/api/versions/${encodeURIComponent(versionId)}/source`,
    { method: 'GET' },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(versionSourceResponseSchema, await response.json(), response.status);
}
