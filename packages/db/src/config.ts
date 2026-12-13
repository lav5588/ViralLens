import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const DEFAULT_EMBEDDING_DIMENSIONS = 1536;
export const MAX_EMBEDDING_DIMENSIONS = 16000;
export const DEFAULT_POOL_MAX = 10;
export const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
export const DEFAULT_CONNECTION_TIMEOUT_MS = 5_000;

export interface DatabaseConfig {
  connectionString: string;
  poolMax: number;
  idleTimeoutMs: number;
  connectionTimeoutMs: number;
  embeddingDimensions: number;
}

function parsePositiveInt(
  rawValue: string | undefined,
  fallback: number,
  name: string,
  max?: number,
): number {
  if (rawValue === undefined || rawValue.trim() === '') {
    return fallback;
  }

  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed <= 0 || (max !== undefined && parsed > max)) {
    const bound = max !== undefined ? ` between 1 and ${String(max)}` : ' > 0';
    throw new Error(`Invalid ${name}: expected an integer${bound}`);
  }

  return parsed;
}

/**
 * Loads `.env` from the current directory or monorepo root if present, without overwriting existing env vars.
 */
export function loadLocalEnv(): void {
  if (typeof process.loadEnvFile !== 'function') {
    return;
  }
  for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
  }
}

/**
 * Resolves and validates the configured embedding vector dimension.
 */
export function getEmbeddingDimensions(env: NodeJS.ProcessEnv = process.env): number {
  return parsePositiveInt(
    env.EMBEDDING_DIMENSIONS,
    DEFAULT_EMBEDDING_DIMENSIONS,
    'EMBEDDING_DIMENSIONS',
    MAX_EMBEDDING_DIMENSIONS,
  );
}

/**
 * Parses and validates PostgreSQL connection and pool settings from environment variables.
 */
export function parseDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  return {
    connectionString,
    poolMax: parsePositiveInt(env.DB_POOL_MAX, DEFAULT_POOL_MAX, 'DB_POOL_MAX', 200),
    idleTimeoutMs: parsePositiveInt(
      env.DB_IDLE_TIMEOUT_MS,
      DEFAULT_IDLE_TIMEOUT_MS,
      'DB_IDLE_TIMEOUT_MS',
    ),
    connectionTimeoutMs: parsePositiveInt(
      env.DB_CONNECTION_TIMEOUT_MS,
      DEFAULT_CONNECTION_TIMEOUT_MS,
      'DB_CONNECTION_TIMEOUT_MS',
    ),
    embeddingDimensions: getEmbeddingDimensions(env),
  };
}

/**
 * Strips connection URLs and credential-like fragments from database errors
 * so diagnostics never expose secrets in logs or responses.
 */
export function sanitizeDbError(error: unknown): string {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unknown database error';

  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;

  const redacted = rawMessage
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DATABASE_URL]')
    .replace(/(password|secret|token|key)=([^\s&;,'"]+)/gi, '$1=[REDACTED]');

  return code ? `[${code}] ${redacted}` : redacted;
}
