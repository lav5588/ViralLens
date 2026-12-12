import type { Pool } from 'pg';
import { runMigrations, type MigrationOptions } from './migrations.js';

/**
 * Deterministically resets the public schema and re-applies all migrations from scratch.
 * Intended for test databases and local development resets.
 */
export async function resetDatabase(pool: Pool, options: MigrationOptions = {}): Promise<string[]> {
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  return runMigrations(pool, options);
}
