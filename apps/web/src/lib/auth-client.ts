import {
  authResponseSchema,
  logoutResponseSchema,
  type AuthUser,
  type LoginRequest,
  type LogoutResponse,
  type SignupRequest,
} from '@virallens/shared';
import {
  AUTH_CSRF_COOKIE_NAME,
  ApiClientError,
  getApiBaseUrl,
  getCookieValue,
  getCsrfHeaders,
  parseErrorResponse,
  parseJsonWithSchema,
  performRequest,
  type ApiClientOptions,
} from './api-client';

export { AUTH_CSRF_COOKIE_NAME, ApiClientError, getApiBaseUrl, getCookieValue };
export type AuthClientOptions = ApiClientOptions;

export async function signup(
  payload: SignupRequest,
  options: AuthClientOptions = {},
): Promise<AuthUser> {
  const response = await performRequest(
    '/api/auth/signup',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const parsed = parseJsonWithSchema(authResponseSchema, await response.json(), response.status);
  return parsed.user;
}

export async function login(
  payload: LoginRequest,
  options: AuthClientOptions = {},
): Promise<AuthUser> {
  const response = await performRequest(
    '/api/auth/login',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const parsed = parseJsonWithSchema(authResponseSchema, await response.json(), response.status);
  return parsed.user;
}

export async function logout(options: AuthClientOptions = {}): Promise<LogoutResponse> {
  const response = await performRequest(
    '/api/auth/logout',
    {
      method: 'POST',
      headers: getCsrfHeaders(options.cookieHeader),
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(logoutResponseSchema, await response.json(), response.status);
}

export async function getCurrentUser(options: AuthClientOptions = {}): Promise<AuthUser | null> {
  const response = await performRequest(
    '/api/auth/me',
    {
      method: 'GET',
    },
    options,
  );

  if (response.status === 401) {
    return null;
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const parsed = parseJsonWithSchema(authResponseSchema, await response.json(), response.status);
  return parsed.user;
}
