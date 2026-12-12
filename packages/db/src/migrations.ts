import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { getEmbeddingDimensions } from './config.js';

export interface MigrationOptions {
  migrationsDir?: string;
  embeddingDimensions?: number;
}

export function resolveDefaultMigrationsDir(): string {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(currentDir, '../migrations'),
    resolve(currentDir, '../../migrations'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error('Could not locate database migrations directory');
}

export function renderMigrationSql(sqlContent: string, embeddingDimensions: number): string {
  if (!Number.isInteger(embeddingDimensions) || embeddingDimensions <= 0) {
    throw new Error('embeddingDimensions must be a positive integer');
  }
  return sqlContent.replaceAll('{{EMBEDDING_DIMENSIONS}}', String(embeddingDimensions));
}

/**
 * Returns the list of already-applied migration filenames in execution order.
 */
export async function getAppliedMigrations(pool: Pool): Promise<string[]> {
  const existsResult = await pool.query<{ exists: boolean }>(
    `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists`,
  );
  if (!existsResult.rows[0]?.exists) {
    return [];
  }

  const result = await pool.query<{ filename: string }>(
    `SELECT filename FROM schema_migrations ORDER BY filename ASC`,
  );
  return result.rows.map((row) => row.filename);
}

/**
 * Applies all pending SQL migrations in deterministic filename order.
 */
export async function runMigrations(pool: Pool, options: MigrationOptions = {}): Promise<string[]> {
  const migrationsDir = options.migrationsDir ?? resolveDefaultMigrationsDir();
  const embeddingDimensions = options.embeddingDimensions ?? getEmbeddingDimensions();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const applied = new Set(await getAppliedMigrations(pool));
  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const newlyApplied: string[] = [];

  for (const filename of files) {
    if (applied.has(filename)) {
      continue;
    }

    const rawSql = readFileSync(resolve(migrationsDir, filename), 'utf8');
    const renderedSql = renderMigrationSql(rawSql, embeddingDimensions);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(renderedSql);
      await client.query(`INSERT INTO schema_migrations (filename) VALUES ($1)`, [filename]);
      await client.query('COMMIT');
      newlyApplied.push(filename);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return newlyApplied;
}
