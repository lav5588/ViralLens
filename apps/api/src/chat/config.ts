export interface ChatConfig {
  apiKey: string | null;
  baseUrl: string;
  chatModel: string;
  embeddingModel: string;
  embeddingDimensions: number;
  requestTimeoutMs: number;
  maxHistoryMessages: number;
  citationExcerptLength: number;
}

export interface ChatConfigOverrides {
  apiKey?: string | null;
  baseUrl?: string;
  chatModel?: string;
  embeddingModel?: string;
  embeddingDimensions?: number;
  requestTimeoutMs?: number;
  maxHistoryMessages?: number;
  citationExcerptLength?: number;
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_CHAT_MODEL = 'gpt-4o-mini';
const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small';
const DEFAULT_EMBEDDING_DIMENSIONS = 1536;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_HISTORY_MESSAGES = 10;
const DEFAULT_CITATION_EXCERPT_LENGTH = 280;

function parsePositiveIntEnv(name: string, rawValue: string | undefined, fallback: number): number {
  if (rawValue === undefined || rawValue.trim() === '') {
    return fallback;
  }
  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves chat, embedding, and provider configuration from environment variables and overrides.
 */
export function resolveChatConfig(
  overrides: ChatConfigOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
): ChatConfig {
  const apiKey =
    overrides.apiKey !== undefined
      ? normalizeOptionalString(overrides.apiKey)
      : normalizeOptionalString(env.AI_API_KEY);

  const rawBaseUrl = overrides.baseUrl ?? env.AI_BASE_URL ?? DEFAULT_BASE_URL;
  const baseUrl = rawBaseUrl.trim().replace(/\/+$/, '');
  if (baseUrl.length === 0) {
    throw new Error('AI_BASE_URL must not be empty');
  }

  const chatModel = (overrides.chatModel ?? env.CHAT_MODEL ?? DEFAULT_CHAT_MODEL).trim();
  if (chatModel.length === 0) {
    throw new Error('CHAT_MODEL must not be empty');
  }

  const embeddingModel = (
    overrides.embeddingModel ??
    env.EMBEDDING_MODEL ??
    DEFAULT_EMBEDDING_MODEL
  ).trim();
  if (embeddingModel.length === 0) {
    throw new Error('EMBEDDING_MODEL must not be empty');
  }

  const embeddingDimensions =
    overrides.embeddingDimensions ??
    parsePositiveIntEnv(
      'EMBEDDING_DIMENSIONS',
      env.EMBEDDING_DIMENSIONS,
      DEFAULT_EMBEDDING_DIMENSIONS,
    );

  const requestTimeoutMs =
    overrides.requestTimeoutMs ??
    parsePositiveIntEnv(
      'CHAT_REQUEST_TIMEOUT_MS',
      env.CHAT_REQUEST_TIMEOUT_MS,
      DEFAULT_REQUEST_TIMEOUT_MS,
    );

  const maxHistoryMessages =
    overrides.maxHistoryMessages ??
    parsePositiveIntEnv(
      'CHAT_MAX_HISTORY_MESSAGES',
      env.CHAT_MAX_HISTORY_MESSAGES,
      DEFAULT_MAX_HISTORY_MESSAGES,
    );

  const citationExcerptLength =
    overrides.citationExcerptLength ??
    parsePositiveIntEnv(
      'CHAT_CITATION_EXCERPT_LENGTH',
      env.CHAT_CITATION_EXCERPT_LENGTH,
      DEFAULT_CITATION_EXCERPT_LENGTH,
    );

  return {
    apiKey,
    baseUrl,
    chatModel,
    embeddingModel,
    embeddingDimensions,
    requestTimeoutMs,
    maxHistoryMessages,
    citationExcerptLength,
  };
}
