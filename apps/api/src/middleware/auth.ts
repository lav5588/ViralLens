import type { AuthUser } from '@virallens/shared';
import { createApiErrorResponse } from '@virallens/shared';
import type { NextFunction, Request, Response } from 'express';
import { hashSessionToken, type AuthConfig } from '../auth/config.js';
import { getCookie } from '../auth/cookies.js';
import type { AuthStore } from '../auth/store.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  user: AuthUser;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

/**
 * Resolves the authenticated session from the HttpOnly cookie and attaches trusted `req.auth`.
 * Never trusts any client-supplied user ID header, query parameter, or body field.
 */
export function createAuthenticateMiddleware(authStore: AuthStore, config: AuthConfig) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const rawToken = getCookie(req, config.sessionCookieName);
    if (!rawToken) {
      next();
      return;
    }

    try {
      const tokenHash = hashSessionToken(rawToken);
      const active = await authStore.findActiveSessionByTokenHash(tokenHash);
      if (active) {
        req.auth = {
          userId: active.user.id,
          sessionId: active.session.id,
          user: active.user,
        };
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Enforces that the request has a valid authenticated session, returning 401 otherwise.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth) {
    res.status(401).json(
      createApiErrorResponse({
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
      }),
    );
    return;
  }

  next();
}
