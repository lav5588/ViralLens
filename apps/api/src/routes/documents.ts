import {
  createApiErrorResponse,
  createValidationErrorResponse,
  documentIdParamSchema,
  listDocumentsQuerySchema,
  paginationQuerySchema,
  updateDocumentRequestSchema,
} from '@virallens/shared';
import {
  generateOpaqueObjectKey,
  sanitizeStorageError,
  type StorageService,
} from '@virallens/storage';
import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import multer from 'multer';
import type { DocumentConfig } from '../documents/config.js';
import { DocumentNotFoundError, type DocumentStore } from '../documents/store.js';
import { validatePdfUpload } from '../documents/validation.js';
import { requireAuth } from '../middleware/auth.js';
import { logOperationalEvent } from '../middleware/security.js';

export interface DocumentsRouterDependencies {
  documentStore: DocumentStore;
  storageService: StorageService;
  config: DocumentConfig;
  originCheckMiddleware: RequestHandler;
  csrfMiddleware: RequestHandler;
  uploadRateLimitMiddleware?: RequestHandler;
}

function createSinglePdfUploadMiddleware(maxUploadSizeBytes: number): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxUploadSizeBytes,
      files: 1,
    },
  }).single('file');

  return (req: Request, res: Response, next: NextFunction): void => {
    upload(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }

      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json(
            createApiErrorResponse({
              code: 'PAYLOAD_TOO_LARGE',
              message: `Uploaded file exceeds maximum allowed size of ${String(maxUploadSizeBytes)} bytes`,
            }),
          );
          return;
        }

        res.status(400).json(
          createApiErrorResponse({
            code: 'VALIDATION_ERROR',
            message: 'Invalid multipart file upload request',
            details: [{ field: 'file', code: err.code, message: err.message }],
          }),
        );
        return;
      }

      res.status(400).json(
        createApiErrorResponse({
          code: 'BAD_REQUEST',
          message: 'Malformed multipart/form-data request',
        }),
      );
    });
  };
}

async function uploadToStorageOrFail(
  storageService: StorageService,
  storageKey: string,
  buffer: Buffer,
  res: Response,
): Promise<boolean> {
  try {
    await storageService.upload({
      key: storageKey,
      body: buffer,
      contentType: 'application/pdf',
      contentLength: buffer.length,
    });
    return true;
  } catch (error) {
    console.error(`[api] document storage upload failed: ${sanitizeStorageError(error)}`);
    res.status(503).json(
      createApiErrorResponse({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Document storage is temporarily unavailable',
      }),
    );
    return false;
  }
}

async function cleanupUploadedObject(
  storageService: StorageService,
  storageKey: string,
): Promise<void> {
  try {
    await storageService.delete(storageKey);
  } catch (cleanupError) {
    console.error(
      `[api] failed to clean up storage object after DB error: ${sanitizeStorageError(cleanupError)}`,
    );
  }
}

/**
 * Creates the /api/documents router for uploading, listing, and inspecting documents and versions.
 */
export function createDocumentsRouter({
  documentStore,
  storageService,
  config,
  originCheckMiddleware,
  csrfMiddleware,
  uploadRateLimitMiddleware,
}: DocumentsRouterDependencies): Router {
  const router = Router();
  const uploadSinglePdf = createSinglePdfUploadMiddleware(config.maxUploadSizeBytes);
  const rateLimitUpload: RequestHandler =
    uploadRateLimitMiddleware ?? ((_req, _res, next) => next());

  router.post(
    '/',
    requireAuth,
    originCheckMiddleware,
    csrfMiddleware,
    rateLimitUpload,
    uploadSinglePdf,
    async (req, res) => {
      const validation = validatePdfUpload(req.file, {
        maxUploadSizeBytes: config.maxUploadSizeBytes,
        rawTitle: (req.body as Record<string, unknown> | undefined)?.title,
        requireTitle: true,
      });

      if (!validation.ok) {
        res.status(validation.status).json(
          createApiErrorResponse({
            code: validation.code,
            message: validation.message,
            details: validation.details,
          }),
        );
        return;
      }

      const storageKey = generateOpaqueObjectKey('documents');
      const uploaded = await uploadToStorageOrFail(
        storageService,
        storageKey,
        validation.data.buffer,
        res,
      );
      if (!uploaded) {
        return;
      }

      try {
        const created = await documentStore.createDocumentWithInitialVersion({
          userId: req.auth!.userId,
          title: validation.data.title,
          originalFilename: validation.data.originalFilename,
          storageKey,
          mimeType: validation.data.mimeType,
          fileSizeBytes: validation.data.fileSizeBytes,
          checksum: validation.data.checksum,
        });

        res.status(201).json(created);
      } catch (error) {
        await cleanupUploadedObject(storageService, storageKey);
        throw error;
      }
    },
  );

  router.get('/', requireAuth, async (req, res) => {
    const parsedQuery = listDocumentsQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json(createValidationErrorResponse(parsedQuery.error));
      return;
    }

    const result = await documentStore.listDocuments({
      userId: req.auth!.userId,
      page: parsedQuery.data.page,
      limit: parsedQuery.data.limit,
      ...(parsedQuery.data.search ? { search: parsedQuery.data.search } : {}),
    });

    res.status(200).json(result);
  });

  router.get('/:documentId', requireAuth, async (req, res) => {
    const parsedParams = documentIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json(createValidationErrorResponse(parsedParams.error));
      return;
    }

    const detail = await documentStore.getDocumentDetail({
      userId: req.auth!.userId,
      documentId: parsedParams.data.documentId,
    });

    if (!detail) {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Document not found',
        }),
      );
      return;
    }

    res.status(200).json(detail);
  });

  router.post(
    '/:documentId/versions',
    requireAuth,
    originCheckMiddleware,
    csrfMiddleware,
    rateLimitUpload,
    async (req, res, next) => {
      const parsedParams = documentIdParamSchema.safeParse(req.params);
      if (!parsedParams.success) {
        res.status(400).json(createValidationErrorResponse(parsedParams.error));
        return;
      }

      const exists = await documentStore.documentExistsForUser({
        userId: req.auth!.userId,
        documentId: parsedParams.data.documentId,
      });

      if (!exists) {
        res.status(404).json(
          createApiErrorResponse({
            code: 'NOT_FOUND',
            message: 'Document not found',
          }),
        );
        return;
      }

      next();
    },
    uploadSinglePdf,
    async (req, res) => {
      const parsedParams = documentIdParamSchema.parse(req.params);

      const validation = validatePdfUpload(req.file, {
        maxUploadSizeBytes: config.maxUploadSizeBytes,
        requireTitle: false,
      });

      if (!validation.ok) {
        res.status(validation.status).json(
          createApiErrorResponse({
            code: validation.code,
            message: validation.message,
            details: validation.details,
          }),
        );
        return;
      }

      const storageKey = generateOpaqueObjectKey('documents');
      const uploaded = await uploadToStorageOrFail(
        storageService,
        storageKey,
        validation.data.buffer,
        res,
      );
      if (!uploaded) {
        return;
      }

      try {
        const created = await documentStore.addDocumentVersion({
          userId: req.auth!.userId,
          documentId: parsedParams.documentId,
          originalFilename: validation.data.originalFilename,
          storageKey,
          mimeType: validation.data.mimeType,
          fileSizeBytes: validation.data.fileSizeBytes,
          checksum: validation.data.checksum,
        });

        res.status(201).json(created);
      } catch (error) {
        await cleanupUploadedObject(storageService, storageKey);
        if (error instanceof DocumentNotFoundError) {
          res.status(404).json(
            createApiErrorResponse({
              code: 'NOT_FOUND',
              message: 'Document not found',
            }),
          );
          return;
        }
        throw error;
      }
    },
  );

  router.get('/:documentId/versions', requireAuth, async (req, res) => {
    const parsedParams = documentIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json(createValidationErrorResponse(parsedParams.error));
      return;
    }

    const parsedQuery = paginationQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json(createValidationErrorResponse(parsedQuery.error));
      return;
    }

    const versions = await documentStore.listDocumentVersions({
      userId: req.auth!.userId,
      documentId: parsedParams.data.documentId,
      page: parsedQuery.data.page,
      limit: parsedQuery.data.limit,
    });

    if (!versions) {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Document not found',
        }),
      );
      return;
    }

    res.status(200).json(versions);
  });

  router.patch(
    '/:documentId',
    requireAuth,
    originCheckMiddleware,
    csrfMiddleware,
    async (req, res) => {
      const parsedParams = documentIdParamSchema.safeParse(req.params);
      if (!parsedParams.success) {
        res.status(400).json(createValidationErrorResponse(parsedParams.error));
        return;
      }

      const parsedBody = updateDocumentRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json(createValidationErrorResponse(parsedBody.error));
        return;
      }

      const updated = await documentStore.updateDocumentTitle({
        userId: req.auth!.userId,
        documentId: parsedParams.data.documentId,
        title: parsedBody.data.title,
      });

      if (!updated) {
        res.status(404).json(
          createApiErrorResponse({
            code: 'NOT_FOUND',
            message: 'Document not found',
          }),
        );
        return;
      }

      res.status(200).json(updated);
    },
  );

  router.delete(
    '/:documentId',
    requireAuth,
    originCheckMiddleware,
    csrfMiddleware,
    async (req, res) => {
      const parsedParams = documentIdParamSchema.safeParse(req.params);
      if (!parsedParams.success) {
        res.status(400).json(createValidationErrorResponse(parsedParams.error));
        return;
      }

      const result = await documentStore.deleteDocument({
        userId: req.auth!.userId,
        documentId: parsedParams.data.documentId,
        storageService,
      });

      if (!result) {
        res.status(404).json(
          createApiErrorResponse({
            code: 'NOT_FOUND',
            message: 'Document not found',
          }),
        );
        return;
      }

      if (result.storageObjectsPendingCleanup) {
        logOperationalEvent({
          event: 'document_deletion_storage_pending',
          level: 'warn',
          ...(req.requestId ? { requestId: req.requestId } : {}),
          userId: req.auth!.userId,
          documentId: parsedParams.data.documentId,
          ...(result.lastError ? { errorMessage: result.lastError } : {}),
        });
      }

      res.status(result.storageObjectsPendingCleanup ? 202 : 200).json(result);
    },
  );

  router.get('/:documentId/deletion-status', requireAuth, async (req, res) => {
    const parsedParams = documentIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json(createValidationErrorResponse(parsedParams.error));
      return;
    }

    const status = await documentStore.getDocumentDeletionStatus({
      userId: req.auth!.userId,
      documentId: parsedParams.data.documentId,
    });

    if (!status) {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Document deletion job not found',
        }),
      );
      return;
    }

    res.status(200).json(status);
  });

  return router;
}
