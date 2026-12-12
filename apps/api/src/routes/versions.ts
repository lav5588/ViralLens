import {
  createApiErrorResponse,
  createValidationErrorResponse,
  versionIdParamSchema,
} from '@virallens/shared';
import type { StorageService } from '@virallens/storage';
import { Router } from 'express';
import type { DocumentStore } from '../documents/store.js';
import { requireAuth } from '../middleware/auth.js';

export interface VersionsRouterDependencies {
  documentStore: DocumentStore;
  storageService?: StorageService;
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
}: VersionsRouterDependencies): Router {
  const router = Router();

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
      const fileBuffer = await storageService.download(meta.storageKey);
      res.setHeader('Content-Type', meta.mimeType || 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${sanitizeDispositionFilename(meta.originalFilename)}"`,
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).send(fileBuffer);
    } catch {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Document file not found',
        }),
      );
    }
  });

  return router;
}
