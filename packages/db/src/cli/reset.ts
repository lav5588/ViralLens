import { createDbPool, loadLocalEnv, resetDatabase, sanitizeDbError } from '../index.js';

loadLocalEnv();

async function main(): Promise<void> {
  const pool = createDbPool();
  try {
    const applied = await resetDatabase(pool);
    console.info(`[db:reset] reset schema and applied: ${applied.join(', ')}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(`[db:reset] failed: ${sanitizeDbError(error)}`);
  process.exit(1);
});
