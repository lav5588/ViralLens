import { createHash } from 'node:crypto';

export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const DEFAULT_BCRYPT_COST = 12;
export const DEFAULT_AUTH_COOKIE_NAME = 'virallens_session';
export const DEFAULT_CSRF_COOKIE_NAME = 'virallens_csrf';
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 20;

export interface AuthConfig {
  isProduction: boolean;
  cookieSecure: boolean;
  sessionCookieName: string;
  csrfCookieName: string;
  sessionTtlSeconds: number;
  bcryptCost: number;
  allowedOrigins: string[];
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
}

export interface AuthConfigOverrides {
  isProduction?: boolean;
  cookieSecure?: boolean;
  sessionCookieName?: string;
  csrfCookieName?: string;
  sessionTtlSeconds?: number;
  bcryptCost?: number;
  allowedOrigins?: string[];
  rateLimitWindowMs?: number;
  rateLimitMaxRequests?: number;
}

function parsePositiveInt(rawValue: string | undefined, fallback: number, name: string): number {
  if (!rawValue || rawValue.trim() === '') {
    return fallback;
  }
  const parsed = Number(rawValue);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export function parseAllowedOrigins(rawOrigins: string | undefined): string[] {
  if (!rawOrigins || rawOrigins.trim() === '') {
    return ['http://localhost:3000'];
  }
  return rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/**
 * Resolves authentication, cookie, and rate-limit configuration from environment variables and overrides.
 */
export function resolveAuthConfig(
  overrides: AuthConfigOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
): AuthConfig {
  const isProduction = overrides.isProduction ?? env.NODE_ENV === 'production';
  const cookieSecure = overrides.cookieSecure ?? isProduction;
  const sessionTtlSeconds =
    overrides.sessionTtlSeconds ??
    parsePositiveInt(env.SESSION_TTL_SECONDS, DEFAULT_SESSION_TTL_SECONDS, 'SESSION_TTL_SECONDS');
  const bcryptCost =
    overrides.bcryptCost ?? parsePositiveInt(env.BCRYPT_COST, DEFAULT_BCRYPT_COST, 'BCRYPT_COST');

  if (bcryptCost < 4 || bcryptCost > 15) {
    throw new Error('BCRYPT_COST must be between 4 and 15');
  }

  return {
    isProduction,
    cookieSecure,
    sessionCookieName: overrides.sessionCookieName ?? DEFAULT_AUTH_COOKIE_NAME,
    csrfCookieName: overrides.csrfCookieName ?? DEFAULT_CSRF_COOKIE_NAME,
    sessionTtlSeconds,
    bcryptCost,
    allowedOrigins: overrides.allowedOrigins ?? parseAllowedOrigins(env.ALLOWED_ORIGINS),
    rateLimitWindowMs:
      overrides.rateLimitWindowMs ??
      parsePositiveInt(
        env.AUTH_RATE_LIMIT_WINDOW_MS,
        DEFAULT_RATE_LIMIT_WINDOW_MS,
        'AUTH_RATE_LIMIT_WINDOW_MS',
      ),
    rateLimitMaxRequests:
      overrides.rateLimitMaxRequests ??
      parsePositiveInt(
        env.AUTH_RATE_LIMIT_MAX_REQUESTS,
        DEFAULT_RATE_LIMIT_MAX_REQUESTS,
        'AUTH_RATE_LIMIT_MAX_REQUESTS',
      ),
  };
}

/**
 * Hashes an opaque session token with SHA-256 before database storage or lookup.
 */
export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}
