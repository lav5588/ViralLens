import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkDbHealth,
  createDbPool,
  getEmbeddingDimensions,
  parseDatabaseConfig,
  renderMigrationSql,
  sanitizeDbError,
} from './index.js';

describe('database config and diagnostics', () => {
  it('parses valid database configuration with defaults', () => {
    const config = parseDatabaseConfig({
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/virallens',
    });

    assert.equal(config.connectionString, 'postgresql://user:pass@localhost:5432/virallens');
    assert.equal(config.poolMax, 10);
    assert.equal(config.embeddingDimensions, 1536);
  });

  it('rejects missing DATABASE_URL and invalid embedding dimensions', () => {
    assert.throws(() => parseDatabaseConfig({}), /DATABASE_URL/);
    assert.throws(
      () => getEmbeddingDimensions({ EMBEDDING_DIMENSIONS: '0' }),
      /EMBEDDING_DIMENSIONS/,
    );
    assert.throws(
      () => getEmbeddingDimensions({ EMBEDDING_DIMENSIONS: 'not-a-number' }),
      /EMBEDDING_DIMENSIONS/,
    );
  });

  it('renders configurable embedding dimensions in migration SQL', () => {
    const sql = renderMigrationSql('embedding VECTOR({{EMBEDDING_DIMENSIONS}})', 768);
    assert.equal(sql, 'embedding VECTOR(768)');
  });

  it('sanitizes connection strings and secrets from database errors', () => {
    const err = new Error(
      'Failed to connect to postgresql://alice:super-secret-pw@db.internal:5432/virallens password=super-secret-pw',
    );
    const sanitized = sanitizeDbError(err);

    assert.equal(sanitized.includes('super-secret-pw'), false);
    assert.equal(sanitized.includes('[REDACTED_DATABASE_URL]'), true);
    assert.equal(sanitized.includes('password=[REDACTED]'), true);
  });

  it('returns safe diagnostics when database connection fails', async () => {
    const pool = createDbPool({
      connectionString: 'postgresql://virallens:top-secret-password@127.0.0.1:59999/virallens',
      poolMax: 1,
      idleTimeoutMs: 1000,
      connectionTimeoutMs: 500,
      embeddingDimensions: 1536,
    });

    try {
      const health = await checkDbHealth(pool);
      assert.equal(health.ok, false);
      assert.ok(health.error);
      assert.equal(health.error.includes('top-secret-password'), false);
    } finally {
      await pool.end();
    }
  });
});
