import {
  documents,
  documentVersions,
  withTransaction,
  type Database,
  type DbExecutor,
} from '@virallens/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  resolveRetrievalConfig,
  type RetrievalConfig,
  type RetrievalConfigOverrides,
  type RetrievalSearchMode,
} from './config.js';
import { RetrievalValidationError } from './errors.js';
import {
  resolveAndValidateRetrievalScope,
  type RetrievalScopeLookup,
  type ValidatedRetrievalScope,
} from './scope.js';

export interface RetrieveChunksInput {
  userId: string;
  queryEmbedding: number[];
  documentId?: string | null | undefined;
  documentIds?: string[] | null | undefined;
  documentTargets?:
    Array<{ documentId: string; versionId?: string | null | undefined }> | null | undefined;
  versionId?: string | null | undefined;
  topK?: number | undefined;
  minSimilarity?: number | undefined;
  searchMode?: RetrievalSearchMode | undefined;
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  documentVersionId: string;
  versionNumber: number;
  chunkIndex: number;
  content: string;
  pageStart: number | null;
  pageEnd: number | null;
  tokenCount: number | null;
  metadata: Record<string, unknown>;
  /** Raw pgvector cosine distance (`0` = identical, `1` = orthogonal, `2` = opposite). */
  cosineDistance: number;
  /** Normalized cosine similarity clamped to `[0, 1]` (`clamp(1 - cosineDistance, 0, 1)`). */
  similarityScore: number;
}

export interface RetrievalResult {
  scope: ValidatedRetrievalScope;
  chunks: RetrievedChunk[];
  insufficientEvidence: boolean;
  topK: number;
  minSimilarity: number;
  searchMode: RetrievalSearchMode;
  candidateCount: number;
}

export interface RetrievalService {
  retrieve(input: RetrieveChunksInput): Promise<RetrievalResult>;
}

interface RawRetrievalRow extends Record<string, unknown> {
  chunk_id: string;
  document_id: string;
  document_title: string;
  document_version_id: string;
  version_number: number | string;
  chunk_index: number | string;
  content: string;
  page_start: number | string | null;
  page_end: number | string | null;
  token_count: number | string | null;
  metadata: Record<string, unknown> | null;
  cosine_distance: number | string;
}

/**
 * Converts a pgvector cosine distance into a `[0, 1]` similarity score.
 */
export function cosineDistanceToSimilarity(distance: number): number {
  if (!Number.isFinite(distance)) {
    return 0;
  }
  return Math.max(0, Math.min(1, 1 - distance));
}

/**
 * Validates a query embedding vector and formats it as a pgvector literal string.
 */
export function validateAndFormatQueryEmbedding(
  embedding: number[],
  expectedDimensions: number,
): string {
  if (!Array.isArray(embedding) || embedding.length === 0) {
    throw new RetrievalValidationError('queryEmbedding must be a non-empty array of numbers');
  }
  if (embedding.length !== expectedDimensions) {
    throw new RetrievalValidationError(
      `queryEmbedding dimension mismatch: expected ${String(expectedDimensions)}, got ${String(embedding.length)}`,
    );
  }

  let squaredNorm = 0;
  for (let i = 0; i < embedding.length; i += 1) {
    const val = embedding[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new RetrievalValidationError('queryEmbedding must contain only finite numbers');
    }
    squaredNorm += val * val;
  }

  if (squaredNorm <= 0) {
    throw new RetrievalValidationError('queryEmbedding must have non-zero magnitude');
  }

  return `[${embedding.join(',')}]`;
}

function validateTopK(topK: number | undefined, config: RetrievalConfig): number {
  if (topK === undefined) {
    return config.defaultTopK;
  }
  if (!Number.isInteger(topK) || topK <= 0 || topK > config.maxTopK) {
    throw new RetrievalValidationError(
      `topK must be an integer between 1 and ${String(config.maxTopK)}`,
    );
  }
  return topK;
}

function validateMinSimilarity(minSimilarity: number | undefined, config: RetrievalConfig): number {
  if (minSimilarity === undefined) {
    return config.defaultMinSimilarity;
  }
  if (
    typeof minSimilarity !== 'number' ||
    !Number.isFinite(minSimilarity) ||
    minSimilarity < 0 ||
    minSimilarity > 1
  ) {
    throw new RetrievalValidationError('minSimilarity must be a finite number between 0 and 1');
  }
  return minSimilarity;
}

function createPostgresScopeLookup(db: DbExecutor): RetrievalScopeLookup {
  return {
    async findDocumentForUser({ userId, documentId }) {
      const [row] = await db
        .select({
          id: documents.id,
          currentVersionId: documents.currentVersionId,
        })
        .from(documents)
        .where(
          and(
            eq(documents.id, documentId),
            eq(documents.userId, userId),
            isNull(documents.deletedAt),
          ),
        )
        .limit(1);

      return row ?? null;
    },
    async findVersionForUser({ userId, documentId, versionId }) {
      const [row] = await db
        .select({
          id: documentVersions.id,
          documentId: documentVersions.documentId,
          status: documentVersions.status,
        })
        .from(documentVersions)
        .innerJoin(
          documents,
          and(
            eq(documents.id, documentVersions.documentId),
            eq(documents.userId, userId),
            isNull(documents.deletedAt),
          ),
        )
        .where(
          and(
            eq(documentVersions.id, versionId),
            eq(documentVersions.documentId, documentId),
            eq(documentVersions.userId, userId),
          ),
        )
        .limit(1);

      return row ?? null;
    },
  };
}

function buildVectorSearchQuery(
  scope: ValidatedRetrievalScope,
  vectorLiteral: string,
  topK: number,
) {
  const scopeFilter =
    scope.mode === 'ALL_LATEST'
      ? sql`
          AND d.current_version_id IS NOT NULL
          AND dc.document_version_id = d.current_version_id
          AND dv.id = d.current_version_id
        `
      : scope.mode === 'DOCUMENTS_LATEST'
        ? sql`
            AND d.id IN (${sql.join(
              scope.documentIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})
            AND dc.document_id IN (${sql.join(
              scope.documentIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})
            AND d.current_version_id IS NOT NULL
            AND dc.document_version_id = d.current_version_id
            AND dv.id = d.current_version_id
          `
        : scope.mode === 'DOCUMENTS_VERSIONS'
          ? sql`
              AND dc.document_version_id IN (${sql.join(
                scope.targets.map((target) => sql`${target.versionId}::uuid`),
                sql`, `,
              )})
              AND dv.id IN (${sql.join(
                scope.targets.map((target) => sql`${target.versionId}::uuid`),
                sql`, `,
              )})
            `
          : sql`
              AND d.id = ${scope.documentId}::uuid
              AND dc.document_id = ${scope.documentId}::uuid
              AND dc.document_version_id = ${scope.versionId}::uuid
              AND dv.id = ${scope.versionId}::uuid
            `;

  return sql<RawRetrievalRow>`
    SELECT
      dc.id AS chunk_id,
      dc.document_id,
      d.title AS document_title,
      dc.document_version_id,
      dv.version_number,
      dc.chunk_index,
      dc.content,
      dc.page_start,
      dc.page_end,
      dc.token_count,
      dc.metadata,
      (dc.embedding <=> ${vectorLiteral}::vector) AS cosine_distance
    FROM document_chunks dc
    INNER JOIN documents d
      ON d.id = dc.document_id
      AND d.user_id = dc.user_id
    INNER JOIN document_versions dv
      ON dv.id = dc.document_version_id
      AND dv.document_id = dc.document_id
      AND dv.user_id = dc.user_id
    WHERE dc.user_id = ${scope.userId}::uuid
      AND d.user_id = ${scope.userId}::uuid
      AND d.deleted_at IS NULL
      AND dv.user_id = ${scope.userId}::uuid
      AND dv.status = 'COMPLETED'
      AND dc.embedding IS NOT NULL
      ${scopeFilter}
    ORDER BY cosine_distance ASC, dc.chunk_index ASC
    LIMIT ${topK}
  `;
}

function mapRawRowToChunk(row: RawRetrievalRow): RetrievedChunk {
  const cosineDistance = Number(row.cosine_distance);
  return {
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    documentVersionId: row.document_version_id,
    versionNumber: Number(row.version_number),
    chunkIndex: Number(row.chunk_index),
    content: row.content,
    pageStart: row.page_start === null ? null : Number(row.page_start),
    pageEnd: row.page_end === null ? null : Number(row.page_end),
    tokenCount: row.token_count === null ? null : Number(row.token_count),
    metadata: row.metadata ?? {},
    cosineDistance,
    similarityScore: cosineDistanceToSimilarity(cosineDistance),
  };
}

/**
 * PostgreSQL + pgvector implementation of version-aware, user-scoped vector retrieval.
 */
export class PostgresRetrievalService implements RetrievalService {
  private readonly getDb: () => Database;
  private readonly config: RetrievalConfig;

  constructor(getDb: () => Database, configOverrides: RetrievalConfigOverrides = {}) {
    this.getDb = getDb;
    this.config = resolveRetrievalConfig(configOverrides);
  }

  async retrieve(input: RetrieveChunksInput): Promise<RetrievalResult> {
    const topK = validateTopK(input.topK, this.config);
    const minSimilarity = validateMinSimilarity(input.minSimilarity, this.config);
    const searchMode = input.searchMode ?? this.config.defaultSearchMode;
    const vectorLiteral = validateAndFormatQueryEmbedding(
      input.queryEmbedding,
      this.config.embeddingDimensions,
    );

    const db = this.getDb();
    const lookup = createPostgresScopeLookup(db);

    // Validate scope ownership, document/version relationship, and COMPLETED status BEFORE vector search.
    const scope = await resolveAndValidateRetrievalScope(lookup, {
      userId: input.userId,
      documentId: input.documentId,
      documentIds: input.documentIds,
      documentTargets: input.documentTargets,
      versionId: input.versionId,
    });

    const query = buildVectorSearchQuery(scope, vectorLiteral, topK);

    const queryResult =
      searchMode === 'exact'
        ? await withTransaction(db, async (tx) => {
            await tx.execute(sql`SET LOCAL enable_indexscan = off`);
            await tx.execute(sql`SET LOCAL enable_bitmapscan = off`);
            return tx.execute<RawRetrievalRow>(query);
          })
        : await db.execute<RawRetrievalRow>(query);

    const candidates = queryResult.rows.map(mapRawRowToChunk);
    const chunks = candidates.filter((chunk) => chunk.similarityScore >= minSimilarity);

    return {
      scope,
      chunks,
      insufficientEvidence: chunks.length === 0,
      topK,
      minSimilarity,
      searchMode,
      candidateCount: candidates.length,
    };
  }
}
