export {
  DEFAULT_CONNECTION_TIMEOUT_MS,
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_POOL_MAX,
  MAX_EMBEDDING_DIMENSIONS,
  getEmbeddingDimensions,
  parseDatabaseConfig,
  sanitizeDbError,
  type DatabaseConfig,
} from './config.js';
export {
  checkDbHealth,
  closeDbPool,
  createDb,
  createDbPool,
  getDb,
  getDbPool,
  withTransaction,
  type Database,
  type DatabaseHealthResult,
  type DatabaseTransaction,
  type DbExecutor,
} from './client.js';
export {
  getAppliedMigrations,
  renderMigrationSql,
  resolveDefaultMigrationsDir,
  runMigrations,
  type MigrationOptions,
} from './migrations.js';
export { resetDatabase } from './reset.js';
export { DEV_SEED_USER_EMAIL, seedDatabase } from './seed.js';
export {
  conversations,
  documentChunks,
  documentVersions,
  documents,
  JOB_STATUSES,
  MESSAGE_ROLES,
  messageSources,
  messages,
  processingJobs,
  schema,
  sessions,
  users,
  vector,
  VERSION_STATUSES,
  type JobStatus,
  type MessageRole,
  type VersionStatus,
} from './schema.js';
