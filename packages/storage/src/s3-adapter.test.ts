import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  PutPublicAccessBlockCommand,
} from '@aws-sdk/client-s3';
import type { StorageConfig } from './config.js';
import { StorageError, StorageObjectNotFoundError, StorageValidationError } from './errors.js';
import { S3StorageService, type S3ClientLike } from './s3-adapter.js';

const testConfig: StorageConfig = {
  endpoint: 'http://localhost:8333',
  region: 'us-east-1',
  bucket: 'virallens-test',
  forcePathStyle: true,
  credentials: {
    accessKeyId: 'test-key',
    secretAccessKey: 'test-secret',
  },
  signedUrlDefaultTtlSeconds: 60,
  signedUrlMaxTtlSeconds: 300,
};

async function readStreamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

describe('S3StorageService (mocked client)', () => {
  it('uploads an object with an opaque key and no public ACL', async () => {
    const sentCommands: unknown[] = [];
    const mockClient: S3ClientLike = {
      async send(command) {
        sentCommands.push(command);
        return { ETag: '"abc123"' };
      },
    };

    const storage = new S3StorageService(testConfig, { client: mockClient });
    const payload = Buffer.from('%PDF-1.4\nhello');
    const result = await storage.upload({
      prefix: 'documents',
      body: payload,
      contentType: 'application/pdf',
    });

    assert.match(result.key, /^documents\/[0-9a-f-]{36}$/i);
    assert.equal(result.eTag, '"abc123"');
    assert.equal(result.contentLength, payload.byteLength);

    assert.equal(sentCommands.length, 1);
    const command = sentCommands[0] as PutObjectCommand;
    assert.equal(command instanceof PutObjectCommand, true);
    assert.equal(command.input.Bucket, 'virallens-test');
    assert.equal(command.input.Key, result.key);
    assert.equal(command.input.ContentType, 'application/pdf');
    assert.equal(command.input.ACL, undefined);
  });

  it('downloads an existing object and throws StorageObjectNotFoundError when missing', async () => {
    const mockClient: S3ClientLike = {
      async send(command) {
        if (command instanceof GetObjectCommand && command.input.Key === 'documents/found') {
          return {
            Body: Readable.from([Buffer.from('pdf-bytes')]),
            ContentType: 'application/pdf',
            ContentLength: 9,
            ETag: '"etag-1"',
          };
        }
        const err = new Error('The specified key does not exist.');
        err.name = 'NoSuchKey';
        throw err;
      },
    };

    const storage = new S3StorageService(testConfig, { client: mockClient });
    const downloaded = await storage.download('documents/found');
    const content = await readStreamToBuffer(downloaded.body);

    assert.equal(downloaded.key, 'documents/found');
    assert.equal(downloaded.contentType, 'application/pdf');
    assert.equal(downloaded.contentLength, 9);
    assert.equal(content.toString('utf8'), 'pdf-bytes');

    await assert.rejects(
      () => storage.download('documents/missing'),
      (error: unknown) =>
        error instanceof StorageObjectNotFoundError && error.key === 'documents/missing',
    );
  });

  it('deletes objects idempotently even when missing', async () => {
    let callCount = 0;
    const mockClient: S3ClientLike = {
      async send(command) {
        assert.equal(command instanceof DeleteObjectCommand, true);
        callCount += 1;
        if (callCount === 2) {
          const err = new Error('NoSuchKey');
          err.name = 'NoSuchKey';
          throw err;
        }
        return {};
      },
    };

    const storage = new S3StorageService(testConfig, { client: mockClient });
    await storage.delete('documents/item-1');
    await storage.delete('documents/item-1');
    assert.equal(callCount, 2);
  });

  it('checks object existence via HeadObjectCommand', async () => {
    const mockClient: S3ClientLike = {
      async send(command) {
        if (command instanceof HeadObjectCommand && command.input.Key === 'documents/present') {
          return {};
        }
        const err = new Error('NotFound');
        err.name = 'NotFound';
        throw err;
      },
    };

    const storage = new S3StorageService(testConfig, { client: mockClient });
    assert.equal(await storage.exists('documents/present'), true);
    assert.equal(await storage.exists('documents/absent'), false);
  });

  it('validates signed URL expiry and delegates to presigner', async () => {
    const mockClient: S3ClientLike = {
      async send() {
        return {};
      },
    };

    let capturedExpiresIn = 0;
    const storage = new S3StorageService(testConfig, {
      client: mockClient,
      presigner: async (_client, command, options) => {
        capturedExpiresIn = options.expiresIn;
        assert.equal(command.input.Key, 'documents/doc-1');
        return `https://s3.local/virallens-test/documents/doc-1?X-Amz-Expires=${String(options.expiresIn)}`;
      },
    });

    const url = await storage.getSignedDownloadUrl('documents/doc-1', { expiresInSeconds: 120 });
    assert.equal(capturedExpiresIn, 120);
    assert.match(url, /X-Amz-Expires=120/);

    await assert.rejects(
      () => storage.getSignedDownloadUrl('documents/doc-1', { expiresInSeconds: 0 }),
      StorageValidationError,
    );
    await assert.rejects(
      () => storage.getSignedDownloadUrl('documents/doc-1', { expiresInSeconds: 9999 }),
      StorageValidationError,
    );
  });

  it('reports health check status and sanitizes errors', async () => {
    const healthyClient: S3ClientLike = {
      async send(command) {
        assert.equal(command instanceof HeadBucketCommand, true);
        return {};
      },
    };
    const healthyStorage = new S3StorageService(testConfig, { client: healthyClient });
    assert.deepEqual(await healthyStorage.checkHealth(), {
      ok: true,
      bucket: 'virallens-test',
    });

    const failingClient: S3ClientLike = {
      async send() {
        throw new Error('Auth failed with secretAccessKey=my-super-secret');
      },
    };
    const failingStorage = new S3StorageService(testConfig, { client: failingClient });
    const health = await failingStorage.checkHealth();
    assert.equal(health.ok, false);
    assert.equal(health.bucket, 'virallens-test');
    assert.equal(health.error?.includes('my-super-secret'), false);
    assert.match(health.error ?? '', /\[REDACTED\]/);
  });

  it('ensures private bucket creation and public access block', async () => {
    const sentCommands: string[] = [];
    const mockClient: S3ClientLike = {
      async send(command) {
        if (command instanceof HeadBucketCommand) {
          sentCommands.push('HeadBucket');
          const err = new Error('NotFound');
          err.name = 'NotFound';
          throw err;
        }
        if (command instanceof CreateBucketCommand) {
          sentCommands.push('CreateBucket');
          return {};
        }
        if (command instanceof PutPublicAccessBlockCommand) {
          sentCommands.push('PutPublicAccessBlock');
          assert.deepEqual(command.input.PublicAccessBlockConfiguration, {
            BlockPublicAcls: true,
            IgnorePublicAcls: true,
            BlockPublicPolicy: true,
            RestrictPublicBuckets: true,
          });
          return {};
        }
        throw new StorageError('Unexpected command');
      },
    };

    const storage = new S3StorageService(testConfig, { client: mockClient });
    await storage.ensurePrivateBucket();
    assert.deepEqual(sentCommands, ['HeadBucket', 'CreateBucket', 'PutPublicAccessBlock']);
  });
});
