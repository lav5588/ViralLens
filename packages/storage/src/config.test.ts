import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_SIGNED_URL_MAX_TTL_SECONDS,
  DEFAULT_SIGNED_URL_TTL_SECONDS,
  parseStorageConfig,
  sanitizeStorageError,
} from './config.js';
import { StorageConfigError } from './errors.js';

describe('storage config and diagnostics', () => {
  it('parses local S3-compatible configuration with endpoint and static credentials', () => {
    const config = parseStorageConfig({
      S3_ENDPOINT: 'http://localhost:8333',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'virallens-local',
      S3_ACCESS_KEY: 'local-access',
      S3_SECRET_KEY: 'local-secret',
      S3_FORCE_PATH_STYLE: 'true',
    });

    assert.deepEqual(config, {
      endpoint: 'http://localhost:8333',
      region: 'us-east-1',
      bucket: 'virallens-local',
      forcePathStyle: true,
      credentials: {
        accessKeyId: 'local-access',
        secretAccessKey: 'local-secret',
      },
      signedUrlDefaultTtlSeconds: DEFAULT_SIGNED_URL_TTL_SECONDS,
      signedUrlMaxTtlSeconds: DEFAULT_SIGNED_URL_MAX_TTL_SECONDS,
    });
  });

  it('parses AWS production configuration without endpoint or static keys for IAM role auth', () => {
    const config = parseStorageConfig({
      S3_REGION: 'us-west-2',
      S3_BUCKET: 'virallens-prod-private',
    });

    assert.equal(config.endpoint, undefined);
    assert.equal(config.credentials, undefined);
    assert.equal(config.forcePathStyle, false);
    assert.equal(config.region, 'us-west-2');
    assert.equal(config.bucket, 'virallens-prod-private');
  });

  it('throws clear StorageConfigError when required config is missing or invalid', () => {
    assert.throws(
      () => parseStorageConfig({ S3_REGION: 'us-east-1' }),
      (error: unknown) =>
        error instanceof StorageConfigError && error.message.includes('S3_BUCKET'),
    );

    assert.throws(
      () => parseStorageConfig({ S3_BUCKET: 'virallens-local' }),
      (error: unknown) =>
        error instanceof StorageConfigError && error.message.includes('S3_REGION'),
    );

    assert.throws(
      () =>
        parseStorageConfig({
          S3_BUCKET: 'virallens-local',
          S3_REGION: 'us-east-1',
          S3_ACCESS_KEY: 'only-access-key',
        }),
      (error: unknown) =>
        error instanceof StorageConfigError &&
        error.message.includes('S3_ACCESS_KEY and S3_SECRET_KEY'),
    );

    assert.throws(
      () =>
        parseStorageConfig({
          S3_BUCKET: 'virallens-local',
          S3_REGION: 'us-east-1',
          S3_ENDPOINT: 'ftp://localhost:8333',
        }),
      (error: unknown) =>
        error instanceof StorageConfigError && error.message.includes('S3_ENDPOINT'),
    );

    assert.throws(
      () =>
        parseStorageConfig({
          S3_BUCKET: 'virallens-local',
          S3_REGION: 'us-east-1',
          S3_ENDPOINT: 'http://user:pass@localhost:8333',
        }),
      (error: unknown) =>
        error instanceof StorageConfigError && error.message.includes('embedded credentials'),
    );
  });

  it('sanitizes credentials and signed URL parameters from error messages', () => {
    const raw = new Error(
      'Request failed for https://AKIA123:supersecret@s3.example.com?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIA123%2F2026&secretAccessKey=topsecret',
    );
    raw.name = 'S3ServiceException';

    const sanitized = sanitizeStorageError(raw);
    assert.equal(sanitized.includes('supersecret'), false);
    assert.equal(sanitized.includes('deadbeef'), false);
    assert.equal(sanitized.includes('topsecret'), false);
    assert.equal(sanitized.includes('AKIA123%2F2026'), false);
    assert.match(sanitized, /\[S3ServiceException\]/);
    assert.match(sanitized, /\[REDACTED\]/);
  });
});
