import { checkDbHealth, getDb, getDbPool } from '@virallens/db';
import { createApiErrorResponse, createHealthStatus } from '@virallens/shared';
import { createStorageService, type StorageService } from '@virallens/storage';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { resolveAuthConfig, type AuthConfigOverrides } from './auth/config.js';
import { PostgresAuthStore, type AuthStore } from './auth/store.js';
import {
  ChatService,
  OpenAIChatModelProvider,
  OpenAIQueryEmbeddingProvider,
  PostgresConversationStore,
  resolveChatConfig,
  type ChatConfigOverrides,
  type ChatModelProvider,
  type ConversationStore,
  type QueryEmbeddingProvider,
} from './chat/index.js';
import { resolveDocumentConfig, type DocumentConfigOverrides } from './documents/config.js';
import { PostgresDocumentStore, type DocumentStore } from './documents/store.js';
import { createAuthenticateMiddleware } from './middleware/auth.js';
import { createCsrfMiddleware, createOriginCheckMiddleware } from './middleware/csrf.js';
import { createRateLimitMiddleware } from './middleware/rate-limit.js';
import {
  createRequestLoggingMiddleware,
  createSecurityHeadersMiddleware,
  logOperationalEvent,
} from './middleware/security.js';
import {
  PostgresRetrievalService,
  type RetrievalScopeLookup,
  type RetrievalService,
} from './retrieval/index.js';
import { createAuthRouter } from './routes/auth.js';
import { createConversationsRouter } from './routes/conversations.js';
import { createDocumentsRouter } from './routes/documents.js';
import { createVersionsRouter } from './routes/versions.js';

export interface CreateAppOptions {
  authStore?: AuthStore;
  authConfig?: AuthConfigOverrides;
  documentStore?: DocumentStore;
  storageService?: StorageService;
  documentConfig?: DocumentConfigOverrides;
  conversationStore?: ConversationStore;
  retrievalService?: RetrievalService;
  queryEmbeddingProvider?: QueryEmbeddingProvider;
  chatModelProvider?: ChatModelProvider;
  chatScopeLookup?: RetrievalScopeLookup;
  chatConfig?: ChatConfigOverrides;
  jsonBodyLimit?: string;
  uploadRateLimit?: { windowMs: number; maxRequests: number };
  chatRateLimit?: { windowMs: number; maxRequests: number };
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
  const chatConfig = resolveChatConfig(options.chatConfig);
  const authStore = options.authStore ?? new PostgresAuthStore(() => getDb());
  const documentStore = options.documentStore ?? new PostgresDocumentStore(() => getDb());
  const storageService = options.storageService ?? createLazyStorageService();
  const conversationStore =
    options.conversationStore ??
    new PostgresConversationStore(() => getDb(), chatConfig.citationExcerptLength);
  const retrievalService =
    options.retrievalService ??
    new PostgresRetrievalService(() => getDb(), {
      embeddingDimensions: chatConfig.embeddingDimensions,
    });
  const queryEmbeddingProvider =
    options.queryEmbeddingProvider ??
    new OpenAIQueryEmbeddingProvider({
      apiKey: chatConfig.apiKey,
      baseUrl: chatConfig.baseUrl,
      model: chatConfig.embeddingModel,
      dimensions: chatConfig.embeddingDimensions,
      requestTimeoutMs: chatConfig.requestTimeoutMs,
    });
  const chatModelProvider =
    options.chatModelProvider ??
    new OpenAIChatModelProvider({
      apiKey: chatConfig.apiKey,
      baseUrl: chatConfig.baseUrl,
      model: chatConfig.chatModel,
      requestTimeoutMs: chatConfig.requestTimeoutMs,
    });
  const chatService = new ChatService({
    conversationStore,
    retrievalService,
    queryEmbeddingProvider,
    chatModelProvider,
    ...(options.chatScopeLookup
      ? { scopeLookup: options.chatScopeLookup }
      : { getDb: () => getDb() }),
    config: chatConfig,
  });
  const allowedOriginSet = new Set(authConfig.allowedOrigins);

  app.disable('x-powered-by');
  app.use(createRequestLoggingMiddleware());
  app.use(createSecurityHeadersMiddleware());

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

  const jsonBodyLimit = options.jsonBodyLimit ?? process.env.API_JSON_BODY_LIMIT ?? '256kb';
  app.use(express.json({ limit: jsonBodyLimit }));
  app.use(createAuthenticateMiddleware(authStore, authConfig));

  app.get('/health', (_req, res) => {
    res.status(200).json(createHealthStatus('api'));
  });

  app.get('/ready', async (_req, res) => {
    try {
      const dbHealth = await checkDbHealth(getDbPool());
      if (!dbHealth.ok) {
        throw new Error(dbHealth.error ?? 'Database health check failed');
      }
      await storageService.checkHealth();
      res.status(200).json(createHealthStatus('api'));
    } catch (error) {
      logOperationalEvent({
        level: 'error',
        event: 'api_readiness_failed',
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      res.status(503).json({
        status: 'error',
        service: 'api',
        timestamp: new Date().toISOString(),
      });
    }
  });

  const rateLimitMiddleware = createRateLimitMiddleware({
    windowMs: authConfig.rateLimitWindowMs,
    maxRequests: authConfig.rateLimitMaxRequests,
    message: 'Too many authentication attempts. Please try again later.',
  });
  const uploadRateLimitMiddleware = createRateLimitMiddleware({
    windowMs: options.uploadRateLimit?.windowMs ?? authConfig.rateLimitWindowMs,
    maxRequests:
      options.uploadRateLimit?.maxRequests ??
      Number(process.env.UPLOAD_RATE_LIMIT_MAX_REQUESTS ?? 30),
    message: 'Too many upload requests. Please try again later.',
    keyGenerator: (req) => req.auth?.userId ?? req.ip ?? 'unknown',
  });
  const chatRateLimitMiddleware = createRateLimitMiddleware({
    windowMs: options.chatRateLimit?.windowMs ?? authConfig.rateLimitWindowMs,
    maxRequests:
      options.chatRateLimit?.maxRequests ?? Number(process.env.CHAT_RATE_LIMIT_MAX_REQUESTS ?? 60),
    message: 'Too many chat requests. Please try again later.',
    keyGenerator: (req) => req.auth?.userId ?? req.ip ?? 'unknown',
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
      uploadRateLimitMiddleware,
    }),
  );

  app.use(
    '/api/versions',
    createVersionsRouter({
      documentStore,
      storageService,
      originCheckMiddleware,
      csrfMiddleware,
    }),
  );

  app.use(
    '/api/conversations',
    createConversationsRouter({
      chatService,
      originCheckMiddleware,
      csrfMiddleware,
      chatRateLimitMiddleware,
    }),
  );

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (
      typeof err === 'object' &&
      err !== null &&
      (('type' in err && err.type === 'entity.too.large') ||
        ('status' in err && err.status === 413))
    ) {
      res.status(413).json(
        createApiErrorResponse({
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds maximum allowed size',
        }),
      );
      return;
    }

    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json(
        createApiErrorResponse({
          code: 'BAD_REQUEST',
          message: 'Malformed JSON request body',
        }),
      );
      return;
    }

    logOperationalEvent({
      event: 'unhandled_request_error',
      level: 'error',
      ...(req.requestId ? { requestId: req.requestId } : {}),
      ...(req.auth?.userId ? { userId: req.auth.userId } : {}),
      method: req.method,
      path: req.path,
    });
    res.status(500).json(
      createApiErrorResponse({
        code: 'INTERNAL_ERROR',
        message: 'An unexpected internal error occurred',
      }),
    );
  });

  return app;
}
