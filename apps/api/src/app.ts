import { getDb } from '@virallens/db';
import { createApiErrorResponse, createHealthStatus } from '@virallens/shared';
import { createStorageService, type StorageService } from '@virallens/storage';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { resolveAuthConfig, type AuthConfigOverrides } from './auth/config.js';
import { PostgresAuthStore, type AuthStore } from './auth/store.js';
import { resolveDocumentConfig, type DocumentConfigOverrides } from './documents/config.js';
import { PostgresDocumentStore, type DocumentStore } from './documents/store.js';
import { createAuthenticateMiddleware } from './middleware/auth.js';
import { createCsrfMiddleware, createOriginCheckMiddleware } from './middleware/csrf.js';
import { createRateLimitMiddleware } from './middleware/rate-limit.js';
import { createAuthRouter } from './routes/auth.js';
import { createDocumentsRouter } from './routes/documents.js';
import { createVersionsRouter } from './routes/versions.js';

export interface CreateAppOptions {
  authStore?: AuthStore;
  authConfig?: AuthConfigOverrides;
  documentStore?: DocumentStore;
  storageService?: StorageService;
  documentConfig?: DocumentConfigOverrides;
}

function createLazyStorageService(): StorageService {
  let cached: StorageService | null = null;
  const resolve = (): StorageService => {
    if (!cached) {
      cached = createStorageService();
    }
    return cached;
  };

  return {
    upload: (input) => resolve().upload(input),
    download: (key) => resolve().download(key),
    delete: (key) => resolve().delete(key),
    exists: (key) => resolve().exists(key),
    getSignedDownloadUrl: (key, options) => {
      const svc = resolve();
      if (!svc.getSignedDownloadUrl) {
        throw new Error('Signed download URLs are not supported by the configured storage service');
      }
      return svc.getSignedDownloadUrl(key, options);
    },
    checkHealth: () => resolve().checkHealth(),
  };
}

/**
 * Creates the Express application with health, authentication, document/version routes, security middleware, and error handling.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const authConfig = resolveAuthConfig(options.authConfig);
  const documentConfig = resolveDocumentConfig(options.documentConfig);
  const authStore = options.authStore ?? new PostgresAuthStore(() => getDb());
  const documentStore = options.documentStore ?? new PostgresDocumentStore(() => getDb());
  const storageService = options.storageService ?? createLazyStorageService();
  const allowedOriginSet = new Set(authConfig.allowedOrigins);

  app.disable('x-powered-by');

  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && allowedOriginSet.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.append('Vary', 'Origin');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  app.use(express.json());
  app.use(createAuthenticateMiddleware(authStore, authConfig));

  app.get('/health', (_req, res) => {
    res.status(200).json(createHealthStatus('api'));
  });

  const rateLimitMiddleware = createRateLimitMiddleware({
    windowMs: authConfig.rateLimitWindowMs,
    maxRequests: authConfig.rateLimitMaxRequests,
  });
  const originCheckMiddleware = createOriginCheckMiddleware(authConfig);
  const csrfMiddleware = createCsrfMiddleware(authConfig);

  app.use(
    '/api/auth',
    createAuthRouter({
      authStore,
      config: authConfig,
      rateLimitMiddleware,
      originCheckMiddleware,
      csrfMiddleware,
    }),
  );

  app.use(
    '/api/documents',
    createDocumentsRouter({
      documentStore,
      storageService,
      config: documentConfig,
      originCheckMiddleware,
      csrfMiddleware,
    }),
  );

  app.use(
    '/api/versions',
    createVersionsRouter({
      documentStore,
    }),
  );

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json(
        createApiErrorResponse({
          code: 'BAD_REQUEST',
          message: 'Malformed JSON request body',
        }),
      );
      return;
    }

    console.error('[api] unhandled request error');
    res.status(500).json(
      createApiErrorResponse({
        code: 'INTERNAL_ERROR',
        message: 'An unexpected internal error occurred',
      }),
    );
  });

  return app;
}
