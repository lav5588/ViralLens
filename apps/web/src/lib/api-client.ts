import { apiErrorResponseSchema, type ApiErrorCode, type ApiErrorDetail } from '@virallens/shared';

export const AUTH_CSRF_COOKIE_NAME = 'virallens_csrf';
const DEFAULT_API_BASE_URL = 'http://localhost:4000';

export interface ApiClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  cookieHeader?: string;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE';
  readonly details?: ApiErrorDetail[];

  constructor(options: {
    status: number;
    code: ApiErrorCode | 'NETWORK_ERROR' | 'INVALID_RESPONSE';
    message: string;
    details?: ApiErrorDetail[];
  }) {
    super(options.message);
    this.name = 'ApiClientError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
  }
}

export function getApiBaseUrl(override?: string): string {
  const raw = override ?? process.env.NEXT_PUBLIC_API_URL ?? DEFAULT_API_BASE_URL;
  return raw.replace(/\/+$/, '');
}

/**
 * Reads a non-HttpOnly cookie (such as the double-submit CSRF token) from document.cookie or a provided cookie string.
 */
export function getCookieValue(name: string, cookieSource?: string): string | null {
  const rawCookies = cookieSource ?? (typeof document !== 'undefined' ? document.cookie : '');
  if (!rawCookies) {
    return null;
  }

  for (const part of rawCookies.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = part.slice(0, eqIndex).trim();
    if (key !== name) {
      continue;
    }
    const rawValue = part.slice(eqIndex + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }

  return null;
}

export function getCsrfHeaders(cookieSource?: string): Record<string, string> {
  const csrfToken = getCookieValue(AUTH_CSRF_COOKIE_NAME, cookieSource);
  return csrfToken ? { 'X-CSRF-Token': csrfToken } : {};
}

export function getFriendlyErrorMessage(status: number, fallback: string): string {
  if (status === 429) {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  if (status >= 500) {
    return 'Something went wrong on our side. Please try again.';
  }
  return fallback;
}

export async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  let rawJson: unknown = null;
  try {
    rawJson = await response.json();
  } catch {
    return new ApiClientError({
      status: response.status,
      code: 'INVALID_RESPONSE',
      message: getFriendlyErrorMessage(response.status, 'Request failed. Please try again.'),
    });
  }

  const parsed = apiErrorResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    return new ApiClientError({
      status: response.status,
      code: 'INVALID_RESPONSE',
      message: getFriendlyErrorMessage(response.status, 'Request failed. Please try again.'),
    });
  }

  return new ApiClientError({
    status: response.status,
    code: parsed.data.error.code,
    message: getFriendlyErrorMessage(response.status, parsed.data.error.message),
    details: parsed.data.error.details,
  });
}

export async function performRequest(
  path: string,
  init: RequestInit,
  options: ApiClientOptions = {},
): Promise<Response> {
  const fetchFn = options.fetchImpl ?? fetch;
  const url = `${getApiBaseUrl(options.baseUrl)}${path}`;

  try {
    return await fetchFn(url, {
      ...init,
      credentials: 'include',
    });
  } catch {
    throw new ApiClientError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Unable to reach the server. Check your connection and try again.',
    });
  }
}

export function parseJsonWithSchema<T>(
  schema: { safeParse: (data: unknown) => { success: true; data: T } | { success: false } },
  rawJson: unknown,
  status: number,
): T {
  const parsed = schema.safeParse(rawJson);
  if (!parsed.success) {
    throw new ApiClientError({
      status,
      code: 'INVALID_RESPONSE',
      message: 'Unexpected response from server.',
    });
  }
  return parsed.data;
}
