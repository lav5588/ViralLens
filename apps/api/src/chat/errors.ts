import { getHttpStatusForErrorCode, type ApiErrorCode } from '@virallens/shared';

export type ChatProviderFailureReason =
  'not_configured' | 'timeout' | 'rate_limit' | 'malformed_output' | 'provider_failure';

/**
 * Thrown when a requested conversation does not exist for the authenticated user.
 */
export class ConversationNotFoundError extends Error {
  readonly code: ApiErrorCode = 'NOT_FOUND';
  readonly statusCode: number;

  constructor(message = 'Conversation not found') {
    super(message);
    this.name = 'ConversationNotFoundError';
    this.statusCode = getHttpStatusForErrorCode(this.code);
  }
}

/**
 * Thrown when the AI embedding or chat model provider fails, times out, rate-limits,
 * or returns malformed output. Never exposes provider API keys or raw credentials.
 */
export class ChatProviderError extends Error {
  readonly code: ApiErrorCode;
  readonly statusCode: number;
  readonly reason: ChatProviderFailureReason;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    options: {
      code?: ApiErrorCode;
      reason: ChatProviderFailureReason;
      retryable: boolean;
      retryAfterMs?: number;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options.cause });
    this.name = 'ChatProviderError';
    this.reason = options.reason;
    this.code =
      options.code ?? (options.reason === 'rate_limit' ? 'RATE_LIMITED' : 'SERVICE_UNAVAILABLE');
    this.statusCode = getHttpStatusForErrorCode(this.code);
    this.retryable = options.retryable;
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs;
    }
  }
}
