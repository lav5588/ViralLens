import {
  conversationIdParamSchema,
  createApiErrorResponse,
  createConversationRequestSchema,
  createValidationErrorResponse,
  listConversationsQuerySchema,
  sendMessageRequestSchema,
  updateConversationRequestSchema,
  updateConversationSelectionRequestSchema,
} from '@virallens/shared';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { ChatProviderError, ConversationNotFoundError, type ChatService } from '../chat/index.js';
import { requireAuth } from '../middleware/auth.js';
import { logOperationalEvent } from '../middleware/security.js';
import { RetrievalError } from '../retrieval/index.js';

export interface ConversationsRouterDependencies {
  chatService: ChatService;
  originCheckMiddleware: RequestHandler;
  csrfMiddleware: RequestHandler;
  chatRateLimitMiddleware?: RequestHandler;
}

function handleChatRouteError(
  error: unknown,
  req: Request,
  res: Response,
  conversationId?: string,
): void {
  if (error instanceof ConversationNotFoundError || error instanceof RetrievalError) {
    res.status(error.statusCode).json(
      createApiErrorResponse({
        code: error.code,
        message: error.message,
      }),
    );
    return;
  }

  if (error instanceof ChatProviderError) {
    logOperationalEvent({
      event: 'chat_provider_error',
      level: error.statusCode >= 500 ? 'error' : 'warn',
      ...(req.requestId ? { requestId: req.requestId } : {}),
      ...(req.auth?.userId ? { userId: req.auth.userId } : {}),
      ...(conversationId ? { conversationId } : {}),
      errorCode: error.code,
      errorMessage: error.message,
    });

    if (error.retryAfterMs !== undefined) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))));
    }
    res.status(error.statusCode).json(
      createApiErrorResponse({
        code: error.code,
        message: error.message,
      }),
    );
    return;
  }

  throw error;
}

/**
 * Creates the /api/conversations router for managing conversations, scope selections,
 * message history, and grounded Q&A.
 */
export function createConversationsRouter({
  chatService,
  originCheckMiddleware,
  csrfMiddleware,
  chatRateLimitMiddleware,
}: ConversationsRouterDependencies): Router {
  const router = Router();
  const rateLimitChat: RequestHandler = chatRateLimitMiddleware ?? ((_req, _res, next) => next());

  router.post(
    '/',
    requireAuth,
    originCheckMiddleware,
    csrfMiddleware,
    rateLimitChat,
    async (req, res) => {
      const parsedBody = createConversationRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json(createValidationErrorResponse(parsedBody.error));
        return;
      }

      try {
        const conversation = await chatService.createConversation({
          userId: req.auth!.userId,
          title: parsedBody.data.title ?? null,
          documentId: parsedBody.data.documentId ?? null,
          versionId: parsedBody.data.versionId ?? null,
        });

        res.status(201).json(conversation);
      } catch (error) {
        handleChatRouteError(error, req, res);
      }
    },
  );

  router.get('/', requireAuth, async (req, res) => {
    const parsedQuery = listConversationsQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json(createValidationErrorResponse(parsedQuery.error));
      return;
    }

    const result = await chatService.listConversations({
      userId: req.auth!.userId,
      page: parsedQuery.data.page,
      limit: parsedQuery.data.limit,
    });

    res.status(200).json(result);
  });

  router.get('/:conversationId/messages', requireAuth, async (req, res) => {
    const parsedParams = conversationIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      res.status(400).json(createValidationErrorResponse(parsedParams.error));
      return;
    }

    const result = await chatService.getConversationMessages({
      userId: req.auth!.userId,
      conversationId: parsedParams.data.conversationId,
    });

    if (!result) {
      res.status(404).json(
        createApiErrorResponse({
          code: 'NOT_FOUND',
          message: 'Conversation not found',
        }),
      );
      return;
    }

    res.status(200).json(result);
  });

  router.patch(
    '/:conversationId/selection',
    requireAuth,
    originCheckMiddleware,
    csrfMiddleware,
    async (req, res) => {
      const parsedParams = conversationIdParamSchema.safeParse(req.params);
      if (!parsedParams.success) {
        res.status(400).json(createValidationErrorResponse(parsedParams.error));
        return;
      }

      const parsedBody = updateConversationSelectionRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json(createValidationErrorResponse(parsedBody.error));
        return;
      }

      try {
        const updated = await chatService.updateConversationSelection({
          userId: req.auth!.userId,
          conversationId: parsedParams.data.conversationId,
          documentId: parsedBody.data.documentId ?? null,
          versionId: parsedBody.data.versionId ?? null,
        });

        res.status(200).json(updated);
      } catch (error) {
        handleChatRouteError(error, req, res, parsedParams.data.conversationId);
      }
    },
  );

  router.patch(
    '/:conversationId',
    requireAuth,
    originCheckMiddleware,
    csrfMiddleware,
    async (req, res) => {
      const parsedParams = conversationIdParamSchema.safeParse(req.params);
      if (!parsedParams.success) {
        res.status(400).json(createValidationErrorResponse(parsedParams.error));
        return;
      }

      const parsedBody = updateConversationRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json(createValidationErrorResponse(parsedBody.error));
        return;
      }

      try {
        const updated = await chatService.renameConversation({
          userId: req.auth!.userId,
          conversationId: parsedParams.data.conversationId,
          title: parsedBody.data.title,
        });

        res.status(200).json(updated);
      } catch (error) {
        handleChatRouteError(error, req, res, parsedParams.data.conversationId);
      }
    },
  );

  router.delete(
    '/:conversationId',
    requireAuth,
    originCheckMiddleware,
    csrfMiddleware,
    async (req, res) => {
      const parsedParams = conversationIdParamSchema.safeParse(req.params);
      if (!parsedParams.success) {
        res.status(400).json(createValidationErrorResponse(parsedParams.error));
        return;
      }

      try {
        const result = await chatService.deleteConversation({
          userId: req.auth!.userId,
          conversationId: parsedParams.data.conversationId,
        });

        res.status(200).json(result);
      } catch (error) {
        handleChatRouteError(error, req, res, parsedParams.data.conversationId);
      }
    },
  );

  router.post(
    '/:conversationId/messages',
    requireAuth,
    originCheckMiddleware,
    csrfMiddleware,
    rateLimitChat,
    async (req, res) => {
      const parsedParams = conversationIdParamSchema.safeParse(req.params);
      if (!parsedParams.success) {
        res.status(400).json(createValidationErrorResponse(parsedParams.error));
        return;
      }

      const parsedBody = sendMessageRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json(createValidationErrorResponse(parsedBody.error));
        return;
      }

      try {
        const response = await chatService.sendMessage({
          userId: req.auth!.userId,
          conversationId: parsedParams.data.conversationId,
          content: parsedBody.data.content,
          documentId: parsedBody.data.documentId,
          documentIds: parsedBody.data.documentIds,
          documentTargets: parsedBody.data.documentTargets,
          versionId: parsedBody.data.versionId,
        });

        res.status(200).json(response);
      } catch (error) {
        handleChatRouteError(error, req, res, parsedParams.data.conversationId);
      }
    },
  );

  return router;
}
