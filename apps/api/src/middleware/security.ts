import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export interface SecurityHeadersOptions {
  isProduction?: boolean;
}

/**
 * Sets baseline HTTP security headers on API responses.
 */
export function createSecurityHeadersMiddleware(options: SecurityHeadersOptions = {}) {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';

  return (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");

    if (isProduction || req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    next();
  };
}

export interface StructuredLogEntry {
  event: string;
  level?: 'info' | 'warn' | 'error';
  requestId?: string;
  userId?: string;
  jobId?: string;
  documentId?: string;
  versionId?: string;
  conversationId?: string;
  method?: string;
  path?: string;
  statusCode?: number;
  durationMs?: number;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Emits a structured operational log entry without secrets or raw document content.
 */
export function logOperationalEvent(entry: StructuredLogEntry): void {
  const payload = JSON.stringify({
    timestamp: new Date().toISOString(),
    ...entry,
  });

  if (entry.level === 'error') {
    console.error(payload);
  } else if (entry.level === 'warn') {
    console.warn(payload);
  } else {
    console.info(payload);
  }
}

/**
 * Attaches a validated or generated X-Request-Id and logs completed HTTP requests
 * with method, route path, status code, durationMs, and authenticated userId.
 */
export function createRequestLoggingMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const incomingId = req.get('x-request-id');
    const requestId =
      incomingId && REQUEST_ID_PATTERN.test(incomingId) ? incomingId : randomUUID();

    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startedAt = Date.now();

    res.on('finish', () => {
      const durationMs = Math.max(0, Date.now() - startedAt);
      const statusCode = res.statusCode;
      logOperationalEvent({
        event: 'http_request',
        level: statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info',
        requestId,
        method: req.method,
        path: req.baseUrl + req.path || req.path,
        statusCode,
        durationMs,
        ...(req.auth?.userId ? { userId: req.auth.userId } : {}),
      });
    });

    next();
  };
}
