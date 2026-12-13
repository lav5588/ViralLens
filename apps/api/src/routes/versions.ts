import {
  createApiErrorResponse,
  createValidationErrorResponse,
  versionIdParamSchema,
} from '@virallens/shared';
import type { StorageService } from '@virallens/storage';
import { Router, type RequestHandler } from 'express';
import type { DocumentStore } from '../documents/store.js';
import { requireAuth } from '../middleware/auth.js';

export interface VersionsRouterDependencies {
  documentStore: DocumentStore;
  storageService?: StorageService;
  originCheckMiddleware?: RequestHandler;
  csrfMiddleware?: RequestHandler;
}

function sanitizeDispositionFilename(filename: string): string {
  return filename.replace(/[\r\n"\\]/g, '_');
}

/**
 * Creates the /api/versions router for querying user-scoped version processing status,
 * extracted source chunks, and original PDF files.
 */
export function createVersionsRouter({
  documentStore,
  storageService,
  originCheckMiddleware,
  csrfMiddleware,
}: VersionsRouterDependencies): Router {
  const router = Router();
  const noopMiddleware: RequestHandler = (_req, _res, next) => next();
  const checkOrigin = originCheckMiddleware ?? noopMiddleware;
  const checkCsrf = csrfMiddleware ?? noopMiddleware;

  router.get('/:versionId/status', requireAuth, async (req, res) => {
    const parsedParams = versionIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json(createValidationErrorResponse(parsedParams.error));
      return;
    }

    const status = await documentStore.getVersionStatus({
      userId: req.auth!.userId,
      versionId: parsedParams.data.versionId,
    });

    if (!status) {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Document version not found',
        }),
      );
      return;
    }

    res.status(200).json(status);
  });

  router.get('/:versionId/source', requireAuth, async (req, res) => {
    const parsedParams = versionIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json(createValidationErrorResponse(parsedParams.error));
      return;
    }

    const source = await documentStore.getVersionSource({
      userId: req.auth!.userId,
      versionId: parsedParams.data.versionId,
    });

    if (!source) {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Document version not found',
        }),
      );
      return;
    }

    res.status(200).json(source);
  });

  router.get('/:versionId/file', requireAuth, async (req, res) => {
    const parsedParams = versionIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json(createValidationErrorResponse(parsedParams.error));
      return;
    }

    const meta = await documentStore.getVersionFileMeta({
      userId: req.auth!.userId,
      versionId: parsedParams.data.versionId,
    });

    if (!meta || !storageService) {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Document version not found',
        }),
      );
      return;
    }

    try {
      const downloaded = await storageService.download(meta.storageKey);
      res.setHeader('Content-Type', meta.mimeType || 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${sanitizeDispositionFilename(meta.originalFilename)}"`,
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // Allow browser built-in PDF viewer to render inline PDFs when opened in a new tab.
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; object-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
      );
      res.removeHeader('X-Frame-Options');
      if (Buffer.isBuffer(downloaded.body)) {
        res.status(200).send(downloaded.body);
      } else {
        res.status(200);
        downloaded.body.on('error', () => {
          if (!res.headersSent) {
            res.status(404).json(
              createApiErrorResponse({
                code: 'NOT_FOUND',
                message: 'Document file not found',
              }),
            );
          } else {
            res.end();
          }
        });
        downloaded.body.pipe(res);
      }
    } catch {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Document file not found',
        }),
      );
    }
  });

  router.delete('/:versionId', requireAuth, checkOrigin, checkCsrf, async (req, res) => {
    const parsedParams = versionIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json(createValidationErrorResponse(parsedParams.error));
      return;
    }

    const result = await documentStore.deleteDocumentVersion({
      userId: req.auth!.userId,
      versionId: parsedParams.data.versionId,
      ...(storageService ? { storageService } : {}),
    });

    if (!result) {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Document version not found',
        }),
      );
      return;
    }

    res.status(200).json(result);
  });

  return router;
}
