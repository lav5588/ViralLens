export type RetrievalSearchMode = 'hnsw' | 'exact';

export interface RetrievalConfig {
  defaultTopK: number;
  maxTopK: number;
  defaultMinSimilarity: number;
  embeddingDimensions: number;
  defaultSearchMode: RetrievalSearchMode;
}

export interface RetrievalConfigOverrides {
  defaultTopK?: number;
  maxTopK?: number;
  defaultMinSimilarity?: number;
  embeddingDimensions?: number;
  defaultSearchMode?: RetrievalSearchMode;
}

const DEFAULT_TOP_K = 8;
const DEFAULT_MAX_TOP_K = 50;
const DEFAULT_MIN_SIMILARITY = 0.25;
const DEFAULT_EMBEDDING_DIMENSIONS = 1536;
const DEFAULT_SEARCH_MODE: RetrievalSearchMode = 'hnsw';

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

function parseSimilarityEnv(name: string, rawValue: string | undefined, fallback: number): number {
  if (rawValue === undefined || rawValue.trim() === '') {
    return fallback;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new Error(`${name} must be a finite number between 0 and 1`);
  }
  return parsed;
}

function parseSearchModeEnv(
  rawValue: string | undefined,
  fallback: RetrievalSearchMode,
): RetrievalSearchMode {
  if (rawValue === undefined || rawValue.trim() === '') {
    return fallback;
  }
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === 'hnsw' || normalized === 'exact') {
    return normalized;
  }
  throw new Error('RETRIEVAL_SEARCH_MODE must be either "hnsw" or "exact"');
}

/**
 * Resolves retrieval service configuration from environment variables and optional overrides.
 *
 * Similarity convention:
 * - Vector search uses pgvector cosine distance (`<=>`), where 0 means identical vectors.
 * - Similarity score is `clamp(1 - cosine_distance, 0, 1)`.
 * - `defaultMinSimilarity` filters out chunks whose similarity score is strictly below this threshold.
 */
export function resolveRetrievalConfig(
  overrides: RetrievalConfigOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
): RetrievalConfig {
  const maxTopK =
    overrides.maxTopK ??
    parsePositiveIntEnv('RETRIEVAL_MAX_TOP_K', env.RETRIEVAL_MAX_TOP_K, DEFAULT_MAX_TOP_K);

  const defaultTopK =
    overrides.defaultTopK ??
    parsePositiveIntEnv('RETRIEVAL_TOP_K', env.RETRIEVAL_TOP_K, DEFAULT_TOP_K);

  if (defaultTopK > maxTopK) {
    throw new Error(
      `RETRIEVAL_TOP_K (${String(defaultTopK)}) cannot exceed RETRIEVAL_MAX_TOP_K (${String(maxTopK)})`,
    );
  }

  const defaultMinSimilarity =
    overrides.defaultMinSimilarity ??
    parseSimilarityEnv(
      'RETRIEVAL_MIN_SIMILARITY',
      env.RETRIEVAL_MIN_SIMILARITY,
      DEFAULT_MIN_SIMILARITY,
    );

  const embeddingDimensions =
    overrides.embeddingDimensions ??
    parsePositiveIntEnv(
      'EMBEDDING_DIMENSIONS',
      env.EMBEDDING_DIMENSIONS,
      DEFAULT_EMBEDDING_DIMENSIONS,
    );

  const defaultSearchMode =
    overrides.defaultSearchMode ??
    parseSearchModeEnv(env.RETRIEVAL_SEARCH_MODE, DEFAULT_SEARCH_MODE);

  return {
    defaultTopK,
    maxTopK,
    defaultMinSimilarity,
    embeddingDimensions,
    defaultSearchMode,
  };
}
