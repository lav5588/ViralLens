import { MAX_DOCUMENT_FILE_SIZE_BYTES } from '@virallens/shared';

export const DEFAULT_MAX_UPLOAD_SIZE_BYTES = 20 * 1024 * 1024; // 20 MiB

export interface DocumentConfig {
  maxUploadSizeBytes: number;
}

export interface DocumentConfigOverrides {
  maxUploadSizeBytes?: number;
}

function parseMaxUploadSize(rawValue: string | undefined, fallback: number): number {
  if (!rawValue || rawValue.trim() === '') {
    return fallback;
  }
  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error('MAX_UPLOAD_SIZE_BYTES must be a positive integer');
  }
  if (parsed > MAX_DOCUMENT_FILE_SIZE_BYTES) {
    throw new Error(
      `MAX_UPLOAD_SIZE_BYTES must not exceed ${String(MAX_DOCUMENT_FILE_SIZE_BYTES)} bytes`,
    );
  }
  return parsed;
}

/**
 * Resolves document upload configuration from environment variables and optional overrides.
 */
export function resolveDocumentConfig(
  overrides: DocumentConfigOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
): DocumentConfig {
  const maxUploadSizeBytes =
    overrides.maxUploadSizeBytes ??
    parseMaxUploadSize(env.MAX_UPLOAD_SIZE_BYTES, DEFAULT_MAX_UPLOAD_SIZE_BYTES);

  if (!Number.isInteger(maxUploadSizeBytes) || maxUploadSizeBytes <= 0) {
    throw new Error('maxUploadSizeBytes must be a positive integer');
  }

  return {
    maxUploadSizeBytes,
  };
}
