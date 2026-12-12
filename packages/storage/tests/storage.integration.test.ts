import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { parseStorageConfig, S3StorageService, StorageObjectNotFoundError } from '../src/index.js';

const config = parseStorageConfig({
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://127.0.0.1:8333',
  S3_REGION: process.env.S3_REGION ?? 'us-east-1',
  S3_BUCKET: process.env.S3_BUCKET ?? 'virallens-local',
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'virallens-local-access-key',
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'virallens-local-secret-key',
  S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE ?? 'true',
});

const storage = new S3StorageService(config);

describe('S3StorageService integration (local S3-compatible storage)', () => {
  before(async () => {
    await storage.ensurePrivateBucket();
  });

  after(() => {
    storage.destroy();
  });

  it('reports healthy bucket connectivity', async () => {
    const health = await storage.checkHealth();
    assert.equal(health.ok, true);
    assert.equal(health.bucket, config.bucket);
  });

  it('uploads, blocks unauthenticated reads, serves signed URLs, downloads, and deletes idempotently', async () => {
    const payload = Buffer.from('%PDF-1.4\n%ViralLens integration test\n');
    const uploaded = await storage.upload({
      prefix: 'integration-tests',
      body: payload,
      contentType: 'application/pdf',
    });

    assert.match(uploaded.key, /^integration-tests\/[0-9a-f-]{36}$/i);
    assert.equal(await storage.exists(uploaded.key), true);

    // Unauthenticated direct HTTP access must be rejected (private bucket).
    const endpointBase = (config.endpoint ?? 'http://127.0.0.1:8333').replace(/\/+$/, '');
    const directUrl = `${endpointBase}/${config.bucket}/${uploaded.key}`;
    const directResponse = await fetch(directUrl);
    assert.notEqual(directResponse.status, 200);

    // Short-lived signed URL allows authorized download, while tampered signature is rejected.
    const signedUrl = await storage.getSignedDownloadUrl(uploaded.key, { expiresInSeconds: 60 });
    const signedResponse = await fetch(signedUrl);
    assert.equal(signedResponse.status, 200);
    const signedBytes = Buffer.from(await signedResponse.arrayBuffer());
    assert.deepEqual(signedBytes, payload);

    const tamperedUrl = signedUrl.replace(/X-Amz-Signature=[^&]+/, 'X-Amz-Signature=0000000000');
    const tamperedResponse = await fetch(tamperedUrl);
    assert.notEqual(tamperedResponse.status, 200);

    // Download via StorageService interface.
    const downloaded = await storage.download(uploaded.key);
    const chunks: Buffer[] = [];
    for await (const chunk of downloaded.body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    assert.deepEqual(Buffer.concat(chunks), payload);

    // Delete and verify idempotency.
    await storage.delete(uploaded.key);
    assert.equal(await storage.exists(uploaded.key), false);
    await storage.delete(uploaded.key);

    await assert.rejects(() => storage.download(uploaded.key), StorageObjectNotFoundError);
  });
});
