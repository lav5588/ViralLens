import { createApiErrorResponse } from '@virallens/shared';
import type { NextFunction, Request, Response } from 'express';
import type { AuthConfig } from '../auth/config.js';
import { constantTimeEqual, getCookie } from '../auth/cookies.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function extractOriginFromReferer(referer: string | undefined): string | null {
  if (!referer) {
    return null;
  }
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

/**
 * Validates that an Origin or Referer header (when present) belongs to ALLOWED_ORIGINS.
 */
export function createOriginCheckMiddleware(config: AuthConfig) {
  const allowed = new Set(config.allowedOrigins);

  return (req: Request, res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    const originHeader = req.get('origin');
    if (originHeader) {
      if (!allowed.has(originHeader)) {
        res.status(403).json(
          createApiErrorResponse({
            code: 'FORBIDDEN',
            message: 'Origin not allowed',
          }),
        );
        return;
      }
      next();
      return;
    }

    const refererOrigin = extractOriginFromReferer(req.get('referer'));
    if (refererOrigin && !allowed.has(refererOrigin)) {
      res.status(403).json(
        createApiErrorResponse({
          code: 'FORBIDDEN',
          message: 'Origin not allowed',
        }),
      );
      return;
    }

    next();
  };
}

/**
 * Enforces double-submit CSRF token validation on cookie-authenticated state-changing requests.
 */
export function createCsrfMiddleware(config: AuthConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    const csrfCookie = getCookie(req, config.csrfCookieName);
    const csrfHeader = req.get('x-csrf-token');

    if (!csrfCookie || !csrfHeader || !constantTimeEqual(csrfCookie, csrfHeader)) {
      res.status(403).json(
        createApiErrorResponse({
          code: 'FORBIDDEN',
          message: 'Invalid or missing CSRF token',
        }),
      );
      return;
    }

    next();
  };
}
