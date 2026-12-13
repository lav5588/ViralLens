import { createDbPool, loadLocalEnv, runMigrations, sanitizeDbError } from '../index.js';

loadLocalEnv();

async function main(): Promise<void> {
  const pool = createDbPool();
  try {
    const applied = await runMigrations(pool);
    if (applied.length === 0) {
      console.info('[db:migrate] no pending migrations');
    } else {
      console.info(`[db:migrate] applied: ${applied.join(', ')}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(`[db:migrate] failed: ${sanitizeDbError(error)}`);
  process.exit(1);
});
