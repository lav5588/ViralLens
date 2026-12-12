import {
  createApiErrorResponse,
  createValidationErrorResponse,
  loginRequestSchema,
  signupRequestSchema,
  type AuthResponse,
  type LogoutResponse,
} from '@virallens/shared';
import { Router, type RequestHandler } from 'express';
import { hashSessionToken, type AuthConfig } from '../auth/config.js';
import {
  clearAuthCookies,
  generateOpaqueToken,
  getCookie,
  setAuthCookies,
} from '../auth/cookies.js';
import { hashPassword, verifyDummyPassword, verifyPassword } from '../auth/password.js';
import { DuplicateEmailError, type AuthStore } from '../auth/store.js';
import { requireAuth } from '../middleware/auth.js';

export interface AuthRouterDependencies {
  authStore: AuthStore;
  config: AuthConfig;
  rateLimitMiddleware: RequestHandler;
  originCheckMiddleware: RequestHandler;
  csrfMiddleware: RequestHandler;
}

/**
 * Creates the /api/auth router implementing signup, login, logout, and /me.
 */
export function createAuthRouter({
  authStore,
  config,
  rateLimitMiddleware,
  originCheckMiddleware,
  csrfMiddleware,
}: AuthRouterDependencies): Router {
  const router = Router();

  router.post('/signup', rateLimitMiddleware, originCheckMiddleware, async (req, res) => {
    const parsed = signupRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(createValidationErrorResponse(parsed.error));
      return;
    }

    const passwordHash = await hashPassword(parsed.data.password, config.bcryptCost);

    let user;
    try {
      user = await authStore.createUser({
        name: parsed.data.name ?? null,
        email: parsed.data.email,
        passwordHash,
      });
    } catch (error) {
      if (error instanceof DuplicateEmailError) {
        res.status(409).json(
          createApiErrorResponse({
            code: 'CONFLICT',
            message: 'An account with this email already exists',
          }),
        );
        return;
      }
      throw error;
    }

    const rawSessionToken = generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + config.sessionTtlSeconds * 1000);

    await authStore.createSession({
      userId: user.id,
      tokenHash: hashSessionToken(rawSessionToken),
      expiresAt,
    });

    setAuthCookies(res, config, rawSessionToken);

    const payload: AuthResponse = { user };
    res.status(201).json(payload);
  });

  router.post('/login', rateLimitMiddleware, originCheckMiddleware, async (req, res) => {
    const parsed = loginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json(createValidationErrorResponse(parsed.error));
      return;
    }

    const existing = await authStore.findUserByEmail(parsed.data.email);
    if (!existing) {
      await verifyDummyPassword(parsed.data.password);
      res.status(401).json(
        createApiErrorResponse({
          code: 'UNAUTHORIZED',
          message: 'Invalid email or password',
        }),
      );
      return;
    }

    const passwordValid = await verifyPassword(parsed.data.password, existing.passwordHash);
    if (!passwordValid) {
      res.status(401).json(
        createApiErrorResponse({
          code: 'UNAUTHORIZED',
          message: 'Invalid email or password',
        }),
      );
      return;
    }

    const rawSessionToken = generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + config.sessionTtlSeconds * 1000);

    await authStore.createSession({
      userId: existing.id,
      tokenHash: hashSessionToken(rawSessionToken),
      expiresAt,
    });

    setAuthCookies(res, config, rawSessionToken);

    const payload: AuthResponse = {
      user: {
        id: existing.id,
        name: existing.name,
        email: existing.email,
        createdAt: existing.createdAt,
        updatedAt: existing.updatedAt,
      },
    };
    res.status(200).json(payload);
  });

  router.post('/logout', requireAuth, originCheckMiddleware, csrfMiddleware, async (req, res) => {
    const rawSessionToken = getCookie(req, config.sessionCookieName);
    if (rawSessionToken) {
      await authStore.revokeSessionByTokenHash(hashSessionToken(rawSessionToken));
    }

    clearAuthCookies(res, config);

    const payload: LogoutResponse = { success: true };
    res.status(200).json(payload);
  });

  router.get('/me', requireAuth, (req, res) => {
    const payload: AuthResponse = {
      user: req.auth!.user,
    };
    res.status(200).json(payload);
  });

  return router;
}
