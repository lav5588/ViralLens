import { createDbPool, loadLocalEnv, sanitizeDbError, seedDatabase } from '../index.js';

loadLocalEnv();

async function main(): Promise<void> {
  const pool = createDbPool();
  try {
    const result = await seedDatabase(pool);
    console.info(
      result.seeded
        ? `[db:seed] seeded demo user ${result.userId}`
        : `[db:seed] demo user already exists (${result.userId})`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(`[db:seed] failed: ${sanitizeDbError(error)}`);
  process.exit(1);
});
