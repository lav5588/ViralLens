import {
  createApiErrorResponse,
  createValidationErrorResponse,
  versionIdParamSchema,
} from '@virallens/shared';
import { Router } from 'express';
import type { DocumentStore } from '../documents/store.js';
import { requireAuth } from '../middleware/auth.js';

export interface VersionsRouterDependencies {
  documentStore: DocumentStore;
}

/**
 * Creates the /api/versions router for querying user-scoped version processing status.
 */
export function createVersionsRouter({ documentStore }: VersionsRouterDependencies): Router {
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

  return router;
}
