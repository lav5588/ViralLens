import crypto from 'node:crypto';
import os from 'node:os';
import { getEmbeddingDimensions } from '@virallens/db';

export interface WorkerConfig {
  workerId: string;
  pollIntervalMs: number;
  leaseDurationMs: number;
  staleCheckIntervalMs: number;
  maxJobAttempts: number;
  chunkMaxTokens: number;
  chunkOverlapTokens: number;
  embeddingBatchSize: number;
  embeddingMaxRetries: number;
  embeddingRetryBaseMs: number;
  embeddingModel: string;
  embeddingDimensions: number;
  aiApiKey?: string;
  aiBaseUrl: string;
}

function parsePositiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function parseNonNegativeInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return parsed;
}

export function parseWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const chunkMaxTokens = parsePositiveInt(env.CHUNK_MAX_TOKENS, 500, 'CHUNK_MAX_TOKENS');
  const chunkOverlapTokens = parseNonNegativeInt(
    env.CHUNK_OVERLAP_TOKENS,
    80,
    'CHUNK_OVERLAP_TOKENS',
  );

  if (chunkOverlapTokens >= chunkMaxTokens) {
    throw new Error('CHUNK_OVERLAP_TOKENS must be less than CHUNK_MAX_TOKENS');
  }

  return {
    workerId:
      env.WORKER_ID?.trim() ||
      `worker-${os.hostname().slice(0, 32)}-${String(process.pid)}-${crypto.randomUUID().slice(0, 8)}`,
    pollIntervalMs: parsePositiveInt(env.WORKER_POLL_INTERVAL_MS, 2000, 'WORKER_POLL_INTERVAL_MS'),
    leaseDurationMs: parsePositiveInt(
      env.WORKER_LEASE_DURATION_MS,
      120_000,
      'WORKER_LEASE_DURATION_MS',
    ),
    staleCheckIntervalMs: parsePositiveInt(
      env.WORKER_STALE_CHECK_INTERVAL_MS,
      30_000,
      'WORKER_STALE_CHECK_INTERVAL_MS',
    ),
    maxJobAttempts: parsePositiveInt(env.WORKER_MAX_ATTEMPTS, 3, 'WORKER_MAX_ATTEMPTS'),
    chunkMaxTokens,
    chunkOverlapTokens,
    embeddingBatchSize: parsePositiveInt(env.EMBEDDING_BATCH_SIZE, 64, 'EMBEDDING_BATCH_SIZE'),
    embeddingMaxRetries: parseNonNegativeInt(env.EMBEDDING_MAX_RETRIES, 3, 'EMBEDDING_MAX_RETRIES'),
    embeddingRetryBaseMs: parsePositiveInt(
      env.EMBEDDING_RETRY_BASE_MS,
      500,
      'EMBEDDING_RETRY_BASE_MS',
    ),
    embeddingModel: env.EMBEDDING_MODEL?.trim() || 'text-embedding-3-small',
    embeddingDimensions: getEmbeddingDimensions(env),
    aiApiKey: env.AI_API_KEY?.trim() || undefined,
    aiBaseUrl: (env.AI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
  };
}
