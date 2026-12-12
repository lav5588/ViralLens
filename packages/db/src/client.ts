import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import { parseDatabaseConfig, sanitizeDbError, type DatabaseConfig } from './config.js';
import { schema } from './schema.js';

export type Database = NodePgDatabase<typeof schema>;
export type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type DbExecutor = Database | DatabaseTransaction;

export interface DatabaseHealthResult {
  ok: boolean;
  error?: string;
}

let sharedPool: Pool | null = null;
let sharedDb: Database | null = null;

/**
 * Creates a configured PostgreSQL connection pool with safe error logging.
 */
export function createDbPool(config: DatabaseConfig = parseDatabaseConfig()): Pool {
  const pool = new Pool({
    connectionString: config.connectionString,
    max: config.poolMax,
    idleTimeoutMillis: config.idleTimeoutMs,
    connectionTimeoutMillis: config.connectionTimeoutMs,
  });

  pool.on('error', (err) => {
    console.error(`[db] unexpected pool error: ${sanitizeDbError(err)}`);
  });

  return pool;
}

/**
 * Wraps a pg Pool with a typed Drizzle database instance.
 */
export function createDb(pool: Pool): Database {
  return drizzle(pool, { schema });
}

/**
 * Returns the process-wide shared pg Pool, creating it lazily on first access.
 */
export function getDbPool(): Pool {
  if (!sharedPool) {
    sharedPool = createDbPool();
  }
  return sharedPool;
}

/**
 * Returns the process-wide shared Drizzle database instance.
 */
export function getDb(): Database {
  if (!sharedDb) {
    sharedDb = createDb(getDbPool());
  }
  return sharedDb;
}

/**
 * Gracefully closes the shared pool if it was initialized.
 * Safe to call even when no database connection was opened.
 */
export async function closeDbPool(): Promise<void> {
  if (sharedPool) {
    const poolToClose = sharedPool;
    sharedPool = null;
    sharedDb = null;
    await poolToClose.end();
  }
}

/**
 * Runs a lightweight connectivity check without leaking connection secrets on failure.
 */
export async function checkDbHealth(pool: Pool): Promise<DatabaseHealthResult> {
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('SELECT 1');
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: sanitizeDbError(error),
    };
  } finally {
    client?.release();
  }
}

/**
 * Executes a callback inside a PostgreSQL transaction.
 * Repositories should accept a `DbExecutor` so callers can compose multi-step invariants.
 */
export async function withTransaction<T>(
  db: Database,
  fn: (tx: DatabaseTransaction) => Promise<T>,
): Promise<T> {
  return db.transaction(fn);
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Executes a callback inside a PostgreSQL transaction with Row-Level Security (RLS)
 * enforced for `userId` via `SET LOCAL ROLE virallens_rls_user` and `app.current_user_id`.
 */
export async function withUserContext<T>(
  db: Database,
  userId: string,
  fn: (tx: DatabaseTransaction) => Promise<T>,
): Promise<T> {
  if (!UUID_PATTERN.test(userId)) {
    throw new Error('withUserContext requires a valid UUID userId');
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE virallens_rls_user`);
    await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
    return fn(tx);
  });
}
