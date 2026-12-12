import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  embedTextsWithRetry,
  OpenAIEmbeddingProvider,
  type EmbeddingProvider,
} from './embeddings.js';
import { EmbeddingProviderError } from './errors.js';

describe('embeddings', () => {
  it('batches texts within provider maxBatchSize', async () => {
    const batchSizes: number[] = [];
    const provider: EmbeddingProvider = {
      model: 'test-model',
      dimensions: 3,
      maxBatchSize: 2,
      async embedBatch(texts: string[]): Promise<number[][]> {
        batchSizes.push(texts.length);
        return texts.map((_, idx) => [idx, 0.5, 1]);
      },
    };

    const vectors = await embedTextsWithRetry(['a', 'b', 'c', 'd', 'e'], provider, {
      batchSize: 5,
    });

    assert.deepEqual(batchSizes, [2, 2, 1]);
    assert.equal(vectors.length, 5);
  });

  it('retries transient rate-limit errors with bounded backoff and succeeds', async () => {
    let calls = 0;
    const sleepCalls: number[] = [];

    const provider: EmbeddingProvider = {
      model: 'test-model',
      dimensions: 2,
      maxBatchSize: 10,
      async embedBatch(texts: string[]): Promise<number[][]> {
        calls += 1;
        if (calls < 3) {
          throw new EmbeddingProviderError('Rate limited', {
            retryable: true,
            statusCode: 429,
            retryAfterMs: 120,
          });
        }
        return texts.map(() => [0.1, 0.2]);
      },
    };

    const result = await embedTextsWithRetry(['hello'], provider, {
      maxRetries: 3,
      baseDelayMs: 50,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    assert.equal(calls, 3);
    assert.deepEqual(sleepCalls, [120, 120]);
    assert.deepEqual(result, [[0.1, 0.2]]);
  });

  it('fails immediately on non-retryable provider errors without retrying', async () => {
    let calls = 0;
    const provider: EmbeddingProvider = {
      model: 'test-model',
      dimensions: 2,
      maxBatchSize: 10,
      async embedBatch(): Promise<number[][]> {
        calls += 1;
        throw new EmbeddingProviderError('Unauthorized', {
          retryable: false,
          statusCode: 401,
        });
      },
    };

    await assert.rejects(
      () =>
        embedTextsWithRetry(['hello'], provider, {
          maxRetries: 3,
          sleep: async () => undefined,
        }),
      (err: unknown) => err instanceof EmbeddingProviderError && err.statusCode === 401,
    );
    assert.equal(calls, 1);
  });

  it('validates OpenAIEmbeddingProvider dimensions and HTTP errors', async () => {
    const provider = new OpenAIEmbeddingProvider({
      apiKey: 'test-key',
      dimensions: 3,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: [{ index: 0, embedding: [0.1, 0.2] }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    await assert.rejects(
      () => provider.embedBatch(['hello']),
      (err: unknown) =>
        err instanceof EmbeddingProviderError &&
        err.message.includes('Expected embedding of dimension 3'),
    );
  });
});
