import { z } from 'zod';

/**
 * Standardized machine-readable API error codes.
 */
export const API_ERROR_CODES = [
  'BAD_REQUEST',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'UNPROCESSABLE_ENTITY',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
  'INVALID_CHAT_SCOPE',
  'VERSION_NOT_READY',
  'INSUFFICIENT_EVIDENCE',
  'PROCESSING_FAILED',
  'DELETION_INCOMPLETE',
] as const;

export const apiErrorCodeSchema = z.enum(API_ERROR_CODES);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

/**
 * Individual field-level error detail.
 * Intentionally excludes raw input values so secrets and document contents are never echoed.
 */
export const apiErrorDetailSchema = z.object({
  field: z.string().min(1).optional(),
  code: z.string().min(1),
  message: z.string().min(1),
});
export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>;

export const apiErrorBodySchema = z.object({
  code: apiErrorCodeSchema,
  message: z.string().min(1),
  details: z.array(apiErrorDetailSchema).optional(),
  requestId: z.string().min(1).optional(),
});
export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;

/**
 * Standard JSON error envelope returned by all API endpoints.
 */
export const apiErrorResponseSchema = z.object({
  error: apiErrorBodySchema,
});
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

const ERROR_HTTP_STATUS_MAP: Record<ApiErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_ERROR: 400,
  INVALID_CHAT_SCOPE: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VERSION_NOT_READY: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  UNPROCESSABLE_ENTITY: 422,
  INSUFFICIENT_EVIDENCE: 422,
  PROCESSING_FAILED: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  DELETION_INCOMPLETE: 500,
  SERVICE_UNAVAILABLE: 503,
};

/**
 * Maps an API error code to its canonical HTTP status code.
 */
export function getHttpStatusForErrorCode(code: ApiErrorCode): number {
  return ERROR_HTTP_STATUS_MAP[code];
}

export interface CreateApiErrorOptions {
  code: ApiErrorCode;
  message: string;
  details?: ApiErrorDetail[];
  requestId?: string;
}

/**
 * Constructs a standardized API error response object.
 */
export function createApiErrorResponse(options: CreateApiErrorOptions): ApiErrorResponse {
  const error: ApiErrorBody = {
    code: options.code,
    message: options.message,
  };

  if (options.details && options.details.length > 0) {
    error.details = options.details.map((detail) => ({
      ...(detail.field ? { field: detail.field } : {}),
      code: detail.code,
      message: detail.message,
    }));
  }

  if (options.requestId) {
    error.requestId = options.requestId;
  }

  return { error };
}

/**
 * Converts a ZodError into safe field-level details without echoing raw input values.
 */
export function formatZodValidationDetails(error: z.ZodError): ApiErrorDetail[] {
  return error.issues.map((issue) => {
    const fieldPath = issue.path
      .filter(
        (segment): segment is string | number =>
          typeof segment === 'string' || typeof segment === 'number',
      )
      .map(String)
      .join('.');

    return {
      ...(fieldPath.length > 0 ? { field: fieldPath } : {}),
      code: issue.code,
      message: issue.message,
    };
  });
}

/**
 * Builds a standardized VALIDATION_ERROR response from a ZodError without leaking secrets or document contents.
 */
export function createValidationErrorResponse(
  error: z.ZodError,
  options?: { message?: string; requestId?: string },
): ApiErrorResponse {
  return createApiErrorResponse({
    code: 'VALIDATION_ERROR',
    message: options?.message ?? 'Request validation failed',
    details: formatZodValidationDetails(error),
    requestId: options?.requestId,
  });
}
