import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';
import type { AuthConfig } from './config.js';

/**
 * Parses a raw Cookie request header into a key-value map.
 */
export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }

  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!key) {
      continue;
    }
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch {
      cookies[key] = rawValue;
    }
  }
  return cookies;
}

/**
 * Reads a single cookie value from the incoming Express request.
 */
export function getCookie(req: Request, name: string): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[name];
}

/**
 * Generates a cryptographically random URL-safe token.
 */
export function generateOpaqueToken(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url');
}

/**
 * Compares two strings in constant time to prevent timing side-channels on CSRF tokens.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function buildSessionCookieOptions(config: AuthConfig): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/',
    maxAge: config.sessionTtlSeconds * 1000,
  };
}

export function buildCsrfCookieOptions(config: AuthConfig): CookieOptions {
  return {
    httpOnly: false,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/',
    maxAge: config.sessionTtlSeconds * 1000,
  };
}

/**
 * Sets both the HttpOnly session cookie and the double-submit CSRF cookie on the response.
 */
export function setAuthCookies(
  res: Response,
  config: AuthConfig,
  sessionToken: string,
  csrfToken: string = generateOpaqueToken(32),
): string {
  res.cookie(config.sessionCookieName, sessionToken, buildSessionCookieOptions(config));
  res.cookie(config.csrfCookieName, csrfToken, buildCsrfCookieOptions(config));
  return csrfToken;
}

/**
 * Clears both session and CSRF cookies using matching security attributes.
 */
export function clearAuthCookies(res: Response, config: AuthConfig): void {
  const sessionOpts = buildSessionCookieOptions(config);
  const csrfOpts = buildCsrfCookieOptions(config);

  res.clearCookie(config.sessionCookieName, {
    httpOnly: sessionOpts.httpOnly,
    sameSite: sessionOpts.sameSite,
    secure: sessionOpts.secure,
    path: sessionOpts.path,
  });
  res.clearCookie(config.csrfCookieName, {
    httpOnly: csrfOpts.httpOnly,
    sameSite: csrfOpts.sameSite,
    secure: csrfOpts.secure,
    path: csrfOpts.path,
  });
}
