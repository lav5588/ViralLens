import { randomUUID } from 'node:crypto';
import { StorageValidationError } from './errors.js';

const DEFAULT_OBJECT_PREFIX = 'objects';
const SAFE_PREFIX_PATTERN = /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/;

/**
 * Generates an opaque, server-side object key using a cryptographically random UUID.
 * User-supplied filenames must never be passed as prefixes or embedded in object keys.
 */
export function generateOpaqueObjectKey(prefix: string = DEFAULT_OBJECT_PREFIX): string {
  const normalizedPrefix = prefix.trim().replace(/^\/+|\/+$/g, '');
  if (!normalizedPrefix || !SAFE_PREFIX_PATTERN.test(normalizedPrefix)) {
    throw new StorageValidationError(
      'Object key prefix must contain only alphanumeric characters, hyphens, underscores, and slashes',
    );
  }

  return `${normalizedPrefix}/${randomUUID()}`;
}

/**
 * Validates that an object key is non-empty, relative, and free of path traversal segments.
 */
export function assertValidObjectKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) {
    throw new StorageValidationError('Object key must not be empty');
  }

  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('\0')) {
    throw new StorageValidationError('Object key contains invalid path characters');
  }

  const segments = trimmed.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new StorageValidationError('Object key contains invalid path segments');
  }

  return trimmed;
}
