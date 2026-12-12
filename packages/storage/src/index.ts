export {
  DEFAULT_SIGNED_URL_MAX_TTL_SECONDS,
  DEFAULT_SIGNED_URL_TTL_SECONDS,
  parseStorageConfig,
  sanitizeStorageError,
  type StorageConfig,
  type StorageCredentials,
} from './config.js';
export {
  StorageConfigError,
  StorageError,
  StorageObjectNotFoundError,
  StorageValidationError,
} from './errors.js';
export { assertValidObjectKey, generateOpaqueObjectKey } from './keys.js';
export {
  createS3Client,
  createStorageService,
  S3StorageService,
  type S3ClientLike,
  type S3Presigner,
  type S3StorageServiceDependencies,
} from './s3-adapter.js';
export type {
  DownloadObjectResult,
  SignedUrlOptions,
  StorageHealthCheckResult,
  StorageService,
  UploadObjectInput,
  UploadObjectResult,
} from './types.js';
