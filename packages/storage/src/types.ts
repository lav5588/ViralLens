import type { Readable } from 'node:stream';

/**
 * Input payload for uploading an object to private storage.
 */
export interface UploadObjectInput {
  /** Optional pre-generated opaque key. When omitted, a server-side opaque key is generated. */
  key?: string;
  /** Optional internal namespace prefix (for example, "documents"). Never pass raw user filenames. */
  prefix?: string;
  body: Buffer | Uint8Array | Readable;
  contentType: string;
  contentLength?: number;
}

/**
 * Result returned after a successful object upload.
 */
export interface UploadObjectResult {
  key: string;
  eTag?: string;
  contentLength?: number;
}

/**
 * Result returned when reading/downloading an object from private storage.
 */
export interface DownloadObjectResult {
  key: string;
  body: Readable;
  contentType?: string;
  contentLength?: number;
  eTag?: string;
}

/**
 * Options for generating a short-lived pre-signed download URL.
 */
export interface SignedUrlOptions {
  expiresInSeconds?: number;
}

/**
 * Result of checking object storage connectivity and bucket accessibility.
 */
export interface StorageHealthCheckResult {
  ok: boolean;
  bucket: string;
  error?: string;
}

/**
 * Storage provider abstraction keeping SDK-specific details behind an interface.
 */
export interface StorageService {
  upload(input: UploadObjectInput): Promise<UploadObjectResult>;
  download(key: string): Promise<DownloadObjectResult>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  getSignedDownloadUrl?(key: string, options?: SignedUrlOptions): Promise<string>;
  checkHealth(): Promise<StorageHealthCheckResult>;
}
