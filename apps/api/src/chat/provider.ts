import { ChatProviderError } from './errors.js';

export interface QueryEmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  embedQuery(text: string): Promise<number[]>;
}

export interface ChatHistoryTurn {
  role: 'USER' | 'ASSISTANT';
  content: string;
}

export interface ChatCompletionInput {
  systemPrompt: string;
  userPrompt: string;
  history?: ChatHistoryTurn[];
}

export interface ChatCompletionResult {
  rawText: string;
}

export interface ChatModelProvider {
  readonly model: string;
  complete(input: ChatCompletionInput): Promise<ChatCompletionResult>;
}

export interface OpenAIProviderBaseOptions {
  apiKey: string | null;
  baseUrl?: string;
  requestTimeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface OpenAIQueryEmbeddingProviderOptions extends OpenAIProviderBaseOptions {
  model?: string;
  dimensions?: number;
}

export interface OpenAIChatModelProviderOptions extends OpenAIProviderBaseOptions {
  model?: string;
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

async function defaultSleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function postOpenAIJsonOnce<TPayload>(options: {
  url: string;
  apiKey: string | null;
  body: Record<string, unknown>;
  timeoutMs: number;
  fetchImpl: typeof fetch;
  operationLabel: string;
}): Promise<TPayload> {
  if (!options.apiKey || options.apiKey.trim().length === 0) {
    throw new ChatProviderError('AI provider is not configured on the server', {
      reason: 'not_configured',
      retryable: false,
    });
  }

  let response: Response;
  try {
    response = await options.fetchImpl(options.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify(options.body),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new ChatProviderError(`${options.operationLabel} timed out`, {
        reason: 'timeout',
        retryable: true,
        cause: error,
      });
    }
    throw new ChatProviderError(`${options.operationLabel} failed due to a network error`, {
      reason: 'provider_failure',
      retryable: true,
      cause: error,
    });
  }

  if (!response.ok) {
    if (response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
      throw new ChatProviderError(`${options.operationLabel} was rate limited`, {
        code: 'RATE_LIMITED',
        reason: 'rate_limit',
        retryable: true,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      });
    }

    const retryable = response.status >= 500;
    throw new ChatProviderError(
      `${options.operationLabel} failed with provider HTTP ${String(response.status)}`,
      {
        reason: 'provider_failure',
        retryable,
      },
    );
  }

  try {
    return (await response.json()) as TPayload;
  } catch (error) {
    throw new ChatProviderError(`${options.operationLabel} returned invalid JSON`, {
      reason: 'malformed_output',
      retryable: false,
      cause: error,
    });
  }
}

async function postOpenAIJson<TPayload>(options: {
  url: string;
  apiKey: string | null;
  body: Record<string, unknown>;
  timeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  operationLabel: string;
}): Promise<TPayload> {
  let attempt = 0;
  for (;;) {
    try {
      return await postOpenAIJsonOnce<TPayload>(options);
    } catch (error) {
      const canRetry =
        error instanceof ChatProviderError &&
        error.retryable &&
        error.reason !== 'rate_limit' &&
        error.reason !== 'timeout' &&
        attempt < options.maxRetries;

      if (!canRetry) {
        throw error;
      }

      const delayMs = options.retryBaseDelayMs * 2 ** attempt;
      attempt += 1;
      await options.sleep(delayMs);
    }
  }
}

/**
 * OpenAI-compatible query embedding provider matching the worker's embedding model & dimensions.
 */
export class OpenAIQueryEmbeddingProvider implements QueryEmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  private readonly apiKey: string | null;
  private readonly baseUrl: string;
  private readonly requestTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: OpenAIQueryEmbeddingProviderOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.model = options.model ?? 'text-embedding-3-small';
    this.dimensions = options.dimensions ?? 1536;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 250;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
  }

  async embedQuery(text: string): Promise<number[]> {
    const payload = await postOpenAIJson<{
      data?: Array<{ index?: number; embedding?: unknown }>;
    }>({
      url: `${this.baseUrl}/embeddings`,
      apiKey: this.apiKey,
      body: {
        model: this.model,
        input: text,
        dimensions: this.dimensions,
      },
      timeoutMs: this.requestTimeoutMs,
      maxRetries: this.maxRetries,
      retryBaseDelayMs: this.retryBaseDelayMs,
      fetchImpl: this.fetchImpl,
      sleep: this.sleep,
      operationLabel: 'Query embedding request',
    });

    const first = Array.isArray(payload.data) ? payload.data[0] : undefined;
    if (
      !first ||
      !Array.isArray(first.embedding) ||
      first.embedding.length !== this.dimensions ||
      first.embedding.some((v) => typeof v !== 'number' || !Number.isFinite(v))
    ) {
      throw new ChatProviderError('Embedding provider returned an unexpected vector payload', {
        reason: 'malformed_output',
        retryable: false,
      });
    }

    return first.embedding as number[];
  }
}

/**
 * OpenAI-compatible chat completion provider requesting structured JSON responses.
 */
export class OpenAIChatModelProvider implements ChatModelProvider {
  readonly model: string;
  private readonly apiKey: string | null;
  private readonly baseUrl: string;
  private readonly requestTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: OpenAIChatModelProviderOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.model = options.model ?? 'gpt-4o-mini';
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 250;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
  }

  async complete(input: ChatCompletionInput): Promise<ChatCompletionResult> {
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: input.systemPrompt },
      ...(input.history ?? []).map((turn) => ({
        role: turn.role === 'USER' ? ('user' as const) : ('assistant' as const),
        content: turn.content,
      })),
      { role: 'user', content: input.userPrompt },
    ];

    const payload = await postOpenAIJson<{
      choices?: Array<{ message?: { content?: unknown } }>;
    }>({
      url: `${this.baseUrl}/chat/completions`,
      apiKey: this.apiKey,
      body: {
        model: this.model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages,
      },
      timeoutMs: this.requestTimeoutMs,
      maxRetries: this.maxRetries,
      retryBaseDelayMs: this.retryBaseDelayMs,
      fetchImpl: this.fetchImpl,
      sleep: this.sleep,
      operationLabel: 'Chat completion request',
    });

    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new ChatProviderError('Chat provider returned an empty or malformed response', {
        reason: 'malformed_output',
        retryable: false,
      });
    }

    return { rawText: content };
  }
}
