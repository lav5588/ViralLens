import { StorageConfigError } from './errors.js';

export const DEFAULT_SIGNED_URL_TTL_SECONDS = 60;
export const DEFAULT_SIGNED_URL_MAX_TTL_SECONDS = 900;

export interface StorageCredentials {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface StorageConfig {
  endpoint?: string;
  region: string;
  bucket: string;
  forcePathStyle: boolean;
  credentials?: StorageCredentials;
  signedUrlDefaultTtlSeconds: number;
  signedUrlMaxTtlSeconds: number;
}

function parseBooleanFlag(rawValue: string | undefined, fallback: boolean, name: string): boolean {
  if (rawValue === undefined || rawValue.trim() === '') {
    return fallback;
  }

  const normalized = rawValue.trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }

  throw new StorageConfigError(`Invalid ${name}: expected "true" or "false"`);
}

function parsePositiveInt(
  rawValue: string | undefined,
  fallback: number,
  name: string,
  max?: number,
): number {
  if (rawValue === undefined || rawValue.trim() === '') {
    return fallback;
  }

  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed <= 0 || (max !== undefined && parsed > max)) {
    const bound = max !== undefined ? ` between 1 and ${String(max)}` : ' > 0';
    throw new StorageConfigError(`Invalid ${name}: expected an integer${bound}`);
  }

  return parsed;
}

function parseOptionalEndpoint(rawValue: string | undefined): string | undefined {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new StorageConfigError('Invalid S3_ENDPOINT: expected a valid http or https URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new StorageConfigError('Invalid S3_ENDPOINT: protocol must be http or https');
  }

  if (parsed.username || parsed.password) {
    throw new StorageConfigError('Invalid S3_ENDPOINT: must not contain embedded credentials');
  }

  return trimmed;
}

/**
 * Parses and validates S3-compatible object storage settings from environment variables.
 *
 * When S3_ACCESS_KEY and S3_SECRET_KEY are omitted, credentials are left undefined so
 * AWS SDK v3 resolves them from the default credential chain (such as IAM roles in production).
 */
export function parseStorageConfig(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const bucket = env.S3_BUCKET?.trim();
  if (!bucket) {
    throw new StorageConfigError('S3_BUCKET environment variable is required');
  }

  const region = env.S3_REGION?.trim();
  if (!region) {
    throw new StorageConfigError('S3_REGION environment variable is required');
  }

  const endpoint = parseOptionalEndpoint(env.S3_ENDPOINT);
  const forcePathStyle = parseBooleanFlag(
    env.S3_FORCE_PATH_STYLE,
    endpoint !== undefined,
    'S3_FORCE_PATH_STYLE',
  );

  const accessKeyId = env.S3_ACCESS_KEY?.trim();
  const secretAccessKey = env.S3_SECRET_KEY?.trim();

  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new StorageConfigError(
      'S3_ACCESS_KEY and S3_SECRET_KEY must either both be set or both be omitted',
    );
  }

  const credentials =
    accessKeyId && secretAccessKey
      ? {
          accessKeyId,
          secretAccessKey,
        }
      : undefined;

  const signedUrlMaxTtlSeconds = parsePositiveInt(
    env.S3_SIGNED_URL_MAX_TTL_SECONDS,
    DEFAULT_SIGNED_URL_MAX_TTL_SECONDS,
    'S3_SIGNED_URL_MAX_TTL_SECONDS',
    86_400,
  );

  const signedUrlDefaultTtlSeconds = parsePositiveInt(
    env.S3_SIGNED_URL_DEFAULT_TTL_SECONDS,
    DEFAULT_SIGNED_URL_TTL_SECONDS,
    'S3_SIGNED_URL_DEFAULT_TTL_SECONDS',
    signedUrlMaxTtlSeconds,
  );

  return {
    ...(endpoint ? { endpoint } : {}),
    region,
    bucket,
    forcePathStyle,
    ...(credentials ? { credentials } : {}),
    signedUrlDefaultTtlSeconds,
    signedUrlMaxTtlSeconds,
  };
}

/**
 * Strips credentials, signed URL signatures, and authorization tokens from storage errors
 * so diagnostics never expose secrets in logs or API responses.
 */
export function sanitizeStorageError(error: unknown): string {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unknown storage error';

  const code =
    typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string'
      ? error.name
      : undefined;

  const redacted = rawMessage
    .replace(/(https?:\/\/)([^:@\s]+):([^@\s]+)@/gi, '$1[REDACTED]:[REDACTED]@')
    .replace(/(X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)=([^&\s]+)/gi, '$1=[REDACTED]')
    .replace(
      /(accessKeyId|secretAccessKey|sessionToken|secret|token|password)\s*[:=]\s*([^\s,;'"&]+)/gi,
      '$1=[REDACTED]',
    );

  return code && code !== 'Error' ? `[${code}] ${redacted}` : redacted;
}
