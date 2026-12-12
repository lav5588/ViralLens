import { Readable } from 'node:stream';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  PutPublicAccessBlockCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { parseStorageConfig, sanitizeStorageError, type StorageConfig } from './config.js';
import { StorageError, StorageObjectNotFoundError, StorageValidationError } from './errors.js';
import { assertValidObjectKey, generateOpaqueObjectKey } from './keys.js';
import type {
  DownloadObjectResult,
  SignedUrlOptions,
  StorageHealthCheckResult,
  StorageService,
  UploadObjectInput,
  UploadObjectResult,
} from './types.js';

export interface S3ClientLike {
  send(command: unknown): Promise<unknown>;
}

export type S3Presigner = (
  client: S3Client,
  command: GetObjectCommand,
  options: { expiresIn: number },
) => Promise<string>;

export interface S3StorageServiceDependencies {
  client?: S3ClientLike;
  presigner?: S3Presigner;
  requestTimeoutMs?: number;
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const record = error as {
    name?: unknown;
    Code?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };

  const name = typeof record.name === 'string' ? record.name : undefined;
  const code = typeof record.Code === 'string' ? record.Code : undefined;
  const status = record.$metadata?.httpStatusCode;

  return (
    status === 404 ||
    name === 'NoSuchKey' ||
    name === 'NotFound' ||
    name === 'NoSuchBucket' ||
    code === 'NoSuchKey' ||
    code === 'NotFound' ||
    code === 'NoSuchBucket'
  );
}

function isUnsupportedPublicAccessBlockError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const record = error as {
    name?: unknown;
    Code?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };

  const name = typeof record.name === 'string' ? record.name : undefined;
  const code = typeof record.Code === 'string' ? record.Code : undefined;
  const status = record.$metadata?.httpStatusCode;

  return (
    status === 501 ||
    status === 405 ||
    name === 'NotImplemented' ||
    name === 'MethodNotAllowed' ||
    code === 'NotImplemented' ||
    code === 'MethodNotAllowed'
  );
}

function toNodeReadable(body: unknown): Readable {
  if (body instanceof Readable) {
    return body;
  }

  if (body instanceof Uint8Array) {
    return Readable.from(body);
  }

  if (typeof body === 'string') {
    return Readable.from(Buffer.from(body));
  }

  if (
    typeof body === 'object' &&
    body !== null &&
    'transformToByteArray' in body &&
    typeof (body as { transformToByteArray: unknown }).transformToByteArray === 'function'
  ) {
    const sdkBody = body as { transformToByteArray(): Promise<Uint8Array> };
    return Readable.from(
      (async function* () {
        yield await sdkBody.transformToByteArray();
      })(),
    );
  }

  if (
    typeof body === 'object' &&
    body !== null &&
    Symbol.asyncIterator in body &&
    typeof (body as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function'
  ) {
    return Readable.from(body as AsyncIterable<unknown>);
  }

  throw new StorageError('Storage response did not include a readable body');
}

/**
 * Creates an AWS SDK v3 S3Client configured for either local S3-compatible storage or AWS S3.
 */
export function createS3Client(config: StorageConfig): S3Client {
  return new S3Client({
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    maxAttempts: 3,
    ...(config.endpoint ? { endpoint: config.endpoint } : {}),
    ...(config.credentials ? { credentials: config.credentials } : {}),
  });
}

/**
 * S3-compatible implementation of StorageService using AWS SDK v3.
 * Supports local S3-compatible endpoints and AWS S3 (including IAM role credential chains)
 * solely via configuration.
 */
export class S3StorageService implements StorageService {
  private readonly config: StorageConfig;
  private readonly client: S3ClientLike;
  private readonly presigner: S3Presigner;
  private readonly requestTimeoutMs: number;

  constructor(config: StorageConfig, deps: S3StorageServiceDependencies = {}) {
    this.config = config;
    this.client = deps.client ?? createS3Client(config);
    this.presigner =
      deps.presigner ?? ((client, command, options) => getSignedUrl(client, command, options));
    this.requestTimeoutMs = deps.requestTimeoutMs ?? 15_000;
  }

  private async sendWithTimeout<T>(command: unknown): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.client.send(command) as Promise<T>,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Storage request timed out after ${String(this.requestTimeoutMs)}ms`));
          }, this.requestTimeoutMs);
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  async upload(input: UploadObjectInput): Promise<UploadObjectResult> {
    const contentType = input.contentType.trim();
    if (!contentType) {
      throw new StorageValidationError('Upload contentType must not be empty');
    }

    const key =
      input.key !== undefined
        ? assertValidObjectKey(input.key)
        : generateOpaqueObjectKey(input.prefix);

    const inferredLength =
      input.contentLength ??
      (Buffer.isBuffer(input.body) || input.body instanceof Uint8Array
        ? input.body.byteLength
        : undefined);

    try {
      const response = await this.sendWithTimeout<{ ETag?: string }>(
        new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
          Body: input.body,
          ContentType: contentType,
          ...(inferredLength !== undefined ? { ContentLength: inferredLength } : {}),
        }),
      );

      return {
        key,
        ...(response?.ETag ? { eTag: response.ETag } : {}),
        ...(inferredLength !== undefined ? { contentLength: inferredLength } : {}),
      };
    } catch (error) {
      throw new StorageError(
        `Failed to upload object: ${sanitizeStorageError(error)}`,
        'STORAGE_UPLOAD_ERROR',
        {
          cause: error,
        },
      );
    }
  }

  async download(key: string): Promise<DownloadObjectResult> {
    const validKey = assertValidObjectKey(key);

    try {
      const response = await this.sendWithTimeout<{
        Body?: unknown;
        ContentType?: string;
        ContentLength?: number;
        ETag?: string;
      }>(
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: validKey,
        }),
      );

      if (response?.Body === undefined || response?.Body === null) {
        throw new StorageError(`Storage object "${validKey}" returned an empty body`);
      }

      return {
        key: validKey,
        body: toNodeReadable(response.Body),
        ...(response.ContentType ? { contentType: response.ContentType } : {}),
        ...(response.ContentLength !== undefined ? { contentLength: response.ContentLength } : {}),
        ...(response.ETag ? { eTag: response.ETag } : {}),
      };
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new StorageObjectNotFoundError(validKey, { cause: error });
      }
      if (error instanceof StorageError) {
        throw error;
      }
      throw new StorageError(
        `Failed to download object: ${sanitizeStorageError(error)}`,
        'STORAGE_DOWNLOAD_ERROR',
        { cause: error },
      );
    }
  }

  async delete(key: string): Promise<void> {
    const validKey = assertValidObjectKey(key);

    try {
      await this.sendWithTimeout(
        new DeleteObjectCommand({
          Bucket: this.config.bucket,
          Key: validKey,
        }),
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return;
      }
      throw new StorageError(
        `Failed to delete object: ${sanitizeStorageError(error)}`,
        'STORAGE_DELETE_ERROR',
        { cause: error },
      );
    }
  }

  async exists(key: string): Promise<boolean> {
    const validKey = assertValidObjectKey(key);

    try {
      await this.sendWithTimeout(
        new HeadObjectCommand({
          Bucket: this.config.bucket,
          Key: validKey,
        }),
      );
      return true;
    } catch (error) {
      if (isNotFoundError(error)) {
        return false;
      }
      throw new StorageError(
        `Failed to check object existence: ${sanitizeStorageError(error)}`,
        'STORAGE_HEAD_ERROR',
        { cause: error },
      );
    }
  }

  async getSignedDownloadUrl(key: string, options: SignedUrlOptions = {}): Promise<string> {
    const validKey = assertValidObjectKey(key);
    const expiresInSeconds = options.expiresInSeconds ?? this.config.signedUrlDefaultTtlSeconds;

    if (
      !Number.isInteger(expiresInSeconds) ||
      expiresInSeconds < 1 ||
      expiresInSeconds > this.config.signedUrlMaxTtlSeconds
    ) {
      throw new StorageValidationError(
        `Signed URL expiry must be an integer between 1 and ${String(this.config.signedUrlMaxTtlSeconds)} seconds`,
      );
    }

    try {
      return await this.presigner(
        this.client as S3Client,
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: validKey,
        }),
        { expiresIn: expiresInSeconds },
      );
    } catch (error) {
      throw new StorageError(
        `Failed to generate signed URL: ${sanitizeStorageError(error)}`,
        'STORAGE_SIGNED_URL_ERROR',
        { cause: error },
      );
    }
  }

  async checkHealth(): Promise<StorageHealthCheckResult> {
    try {
      await this.client.send(
        new HeadBucketCommand({
          Bucket: this.config.bucket,
        }),
      );

      return {
        ok: true,
        bucket: this.config.bucket,
      };
    } catch (error) {
      return {
        ok: false,
        bucket: this.config.bucket,
        error: sanitizeStorageError(error),
      };
    }
  }

  /**
   * Ensures the configured private bucket exists and has public access blocked where supported.
   * Intended for local development and integration test setup.
   */
  async ensurePrivateBucket(): Promise<void> {
    let bucketExists = false;
    try {
      await this.client.send(
        new HeadBucketCommand({
          Bucket: this.config.bucket,
        }),
      );
      bucketExists = true;
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw new StorageError(
          `Failed to inspect bucket: ${sanitizeStorageError(error)}`,
          'STORAGE_BUCKET_ERROR',
          { cause: error },
        );
      }
    }

    if (!bucketExists) {
      try {
        await this.client.send(
          new CreateBucketCommand({
            Bucket: this.config.bucket,
          }),
        );
      } catch (error) {
        throw new StorageError(
          `Failed to create bucket: ${sanitizeStorageError(error)}`,
          'STORAGE_BUCKET_CREATE_ERROR',
          { cause: error },
        );
      }
    }

    try {
      await this.client.send(
        new PutPublicAccessBlockCommand({
          Bucket: this.config.bucket,
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: true,
            IgnorePublicAcls: true,
            BlockPublicPolicy: true,
            RestrictPublicBuckets: true,
          },
        }),
      );
    } catch (error) {
      if (!isUnsupportedPublicAccessBlockError(error)) {
        throw new StorageError(
          `Failed to enforce public access block: ${sanitizeStorageError(error)}`,
          'STORAGE_PUBLIC_ACCESS_BLOCK_ERROR',
          { cause: error },
        );
      }
    }
  }

  /**
   * Closes the underlying S3 client if it exposes a destroy method.
   */
  destroy(): void {
    const maybeDestroyable = this.client as { destroy?: () => void };
    maybeDestroyable.destroy?.();
  }
}

/**
 * Validates environment configuration and constructs an S3StorageService instance.
 */
export function createStorageService(env: NodeJS.ProcessEnv = process.env): S3StorageService {
  const config = parseStorageConfig(env);
  return new S3StorageService(config);
}
