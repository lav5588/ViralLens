/**
 * Base error class for object storage operations.
 */
export class StorageError extends Error {
  public readonly code: string;

  constructor(message: string, code = 'STORAGE_ERROR', options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
  }
}

/**
 * Thrown when storage configuration is missing or invalid at startup.
 */
export class StorageConfigError extends StorageError {
  constructor(message: string) {
    super(message, 'STORAGE_CONFIG_ERROR');
    this.name = 'StorageConfigError';
  }
}

/**
 * Thrown when a requested object key does not exist in private storage.
 */
export class StorageObjectNotFoundError extends StorageError {
  public readonly key: string;

  constructor(key: string, options?: { cause?: unknown }) {
    super(`Storage object not found: ${key}`, 'STORAGE_NOT_FOUND', options);
    this.name = 'StorageObjectNotFoundError';
    this.key = key;
  }
}

/**
 * Thrown when an object key or signed URL parameter is invalid.
 */
export class StorageValidationError extends StorageError {
  constructor(message: string) {
    super(message, 'STORAGE_VALIDATION_ERROR');
    this.name = 'StorageValidationError';
  }
}
