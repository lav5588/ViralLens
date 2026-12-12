import { EmbeddingProviderError } from './errors.js';

export interface EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  readonly maxBatchSize: number;
  embedBatch(texts: string[]): Promise<number[][]>;
}

export interface OpenAIEmbeddingProviderOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  dimensions?: number;
  maxBatchSize?: number;
  fetchImpl?: typeof fetch;
}

export interface EmbedRetryOptions {
  batchSize?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly model: string;
  readonly dimensions: number;
  readonly maxBatchSize: number;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAIEmbeddingProviderOptions) {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new EmbeddingProviderError('AI_API_KEY is required for OpenAIEmbeddingProvider', {
        retryable: false,
      });
    }
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.model = options.model ?? 'text-embedding-3-small';
    this.dimensions = options.dimensions ?? 1536;
    this.maxBatchSize = options.maxBatchSize ?? 64;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    if (texts.length > this.maxBatchSize) {
      throw new EmbeddingProviderError(
        `Batch size ${String(texts.length)} exceeds maxBatchSize ${String(this.maxBatchSize)}`,
        { retryable: false },
      );
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          input: texts,
          dimensions: this.dimensions,
        }),
      });
    } catch (error) {
      throw new EmbeddingProviderError('Embedding request failed due to network error', {
        retryable: true,
        cause: error,
      });
    }

    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
      throw new EmbeddingProviderError(
        `Embedding provider returned HTTP ${String(response.status)}`,
        {
          retryable,
          statusCode: response.status,
          retryAfterMs,
        },
      );
    }

    const payload = (await response.json()) as {
      data?: Array<{ index: number; embedding: number[] }>;
    };

    if (!Array.isArray(payload.data) || payload.data.length !== texts.length) {
      throw new EmbeddingProviderError('Embedding provider returned unexpected payload shape', {
        retryable: false,
      });
    }

    const ordered = [...payload.data].sort((a, b) => a.index - b.index);
    return ordered.map((item) => {
      if (!Array.isArray(item.embedding) || item.embedding.length !== this.dimensions) {
        throw new EmbeddingProviderError(
          `Expected embedding of dimension ${String(this.dimensions)}, got ${String(item.embedding?.length ?? 0)}`,
          { retryable: false },
        );
      }
      return item.embedding;
    });
  }
}

/**
 * Embeds texts in batches within provider limits, retrying transient/rate-limit errors with bounded backoff.
 */
export async function embedTextsWithRetry(
  texts: string[],
  provider: EmbeddingProvider,
  options: EmbedRetryOptions = {},
): Promise<number[][]> {
  if (texts.length === 0) {
    return [];
  }

  const effectiveBatchSize = Math.max(
    1,
    Math.min(options.batchSize ?? provider.maxBatchSize, provider.maxBatchSize),
  );
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const sleep = options.sleep ?? defaultSleep;

  const allEmbeddings: number[][] = [];

  for (let offset = 0; offset < texts.length; offset += effectiveBatchSize) {
    const batch = texts.slice(offset, offset + effectiveBatchSize);

    let attempt = 0;
    while (true) {
      try {
        const batchEmbeddings = await provider.embedBatch(batch);
        if (batchEmbeddings.length !== batch.length) {
          throw new EmbeddingProviderError(
            `Embedding count mismatch: expected ${String(batch.length)}, got ${String(batchEmbeddings.length)}`,
            { retryable: false },
          );
        }
        allEmbeddings.push(...batchEmbeddings);
        break;
      } catch (error) {
        const isRetryable = error instanceof EmbeddingProviderError ? error.retryable : false;

        if (!isRetryable || attempt >= maxRetries) {
          throw error;
        }

        const retryAfterMs =
          error instanceof EmbeddingProviderError ? error.retryAfterMs : undefined;
        const backoffMs = baseDelayMs * 2 ** attempt;
        const waitMs = Math.max(backoffMs, retryAfterMs ?? 0);
        attempt += 1;
        await sleep(waitMs);
      }
    }
  }

  return allEmbeddings;
}
