import {
  resolveChatScope,
  uuidSchema,
  type ChatScopeSelection,
  type ResolvedChatScope,
} from '@virallens/shared';
import {
  InvalidRetrievalScopeError,
  RetrievalScopeNotFoundError,
  RetrievalVersionNotReadyError,
} from './errors.js';

export interface RetrievalScopeLookup {
  findDocumentForUser(input: {
    userId: string;
    documentId: string;
  }): Promise<{ id: string; currentVersionId: string | null } | null>;
  findVersionForUser(input: {
    userId: string;
    documentId: string;
    versionId: string;
  }): Promise<{ id: string; documentId: string; status: string } | null>;
}

export type ValidatedRetrievalScope =
  | {
      mode: 'ALL_LATEST';
      userId: string;
    }
  | {
      mode: 'DOCUMENT_LATEST';
      userId: string;
      documentId: string;
      versionId: string;
    }
  | {
      mode: 'DOCUMENTS_LATEST';
      userId: string;
      documentIds: string[];
    }
  | {
      mode: 'DOCUMENTS_VERSIONS';
      userId: string;
      targets: Array<{ documentId: string; versionId: string }>;
    }
  | {
      mode: 'DOCUMENT_VERSION';
      userId: string;
      documentId: string;
      versionId: string;
    };

export type ParsedRetrievalScope =
  | { userId: string; scope: ResolvedChatScope }
  | { userId: string; scope: { mode: 'DOCUMENTS_LATEST'; documentIds: string[] } }
  | {
      userId: string;
      scope: {
        mode: 'DOCUMENTS_VERSIONS';
        targets: Array<{ documentId: string; versionId: string | null }>;
      };
    };

/**
 * Pure structural scope resolver that enforces product scope rules before any DB query:
 * - Rejects `versionId` without a single `documentId`.
 * - Validates UUID format for `userId`, `documentId`, `documentIds`, `documentTargets`, and `versionId`.
 */
export function parseRetrievalScopeRequest(input: {
  userId: string;
  documentId?: string | null | undefined;
  documentIds?: string[] | null | undefined;
  documentTargets?:
    Array<{ documentId: string; versionId?: string | null | undefined }> | null | undefined;
  versionId?: string | null | undefined;
}): ParsedRetrievalScope {
  const userIdParsed = uuidSchema.safeParse(input.userId);
  if (!userIdParsed.success) {
    throw new InvalidRetrievalScopeError('Authenticated userId must be a valid UUID');
  }

  if (Array.isArray(input.documentTargets) && input.documentTargets.length > 0) {
    const deduped = new Map<string, string | null>();
    for (const target of input.documentTargets) {
      if (!uuidSchema.safeParse(target.documentId).success) {
        throw new InvalidRetrievalScopeError(
          'Every documentId in documentTargets must be a valid UUID',
        );
      }
      const verId = target.versionId ?? null;
      if (verId !== null && !uuidSchema.safeParse(verId).success) {
        throw new InvalidRetrievalScopeError(
          'Every versionId in documentTargets must be a valid UUID',
        );
      }
      deduped.set(target.documentId, verId);
    }

    return {
      userId: userIdParsed.data,
      scope: {
        mode: 'DOCUMENTS_VERSIONS',
        targets: Array.from(deduped.entries()).map(([documentId, versionId]) => ({
          documentId,
          versionId,
        })),
      },
    };
  }

  const normalizedDocIds = Array.isArray(input.documentIds)
    ? Array.from(new Set(input.documentIds.filter(Boolean)))
    : [];

  if (normalizedDocIds.length > 1) {
    if (input.versionId !== undefined && input.versionId !== null) {
      throw new InvalidRetrievalScopeError(
        'versionId cannot be specified when multiple documents are selected',
      );
    }
    for (const id of normalizedDocIds) {
      if (!uuidSchema.safeParse(id).success) {
        throw new InvalidRetrievalScopeError(
          'Every documentId in documentIds must be a valid UUID',
        );
      }
    }
    return {
      userId: userIdParsed.data,
      scope: {
        mode: 'DOCUMENTS_LATEST',
        documentIds: normalizedDocIds,
      },
    };
  }

  const effectiveDocumentId =
    input.documentId ?? (normalizedDocIds.length === 1 ? normalizedDocIds[0]! : null);

  const selection: ChatScopeSelection = {
    documentId: effectiveDocumentId,
    versionId: input.versionId ?? null,
  };

  if (selection.versionId !== null && selection.documentId === null) {
    throw new InvalidRetrievalScopeError('versionId cannot be specified without documentId');
  }

  if (selection.documentId !== null && !uuidSchema.safeParse(selection.documentId).success) {
    throw new InvalidRetrievalScopeError('documentId must be a valid UUID');
  }

  if (selection.versionId !== null && !uuidSchema.safeParse(selection.versionId).success) {
    throw new InvalidRetrievalScopeError('versionId must be a valid UUID');
  }

  return {
    userId: userIdParsed.data,
    scope: resolveChatScope(selection),
  };
}

/**
 * Validates retrieval scope ownership, document/version relationship, and COMPLETED status
 * against the database BEFORE any vector search executes.
 */
export async function resolveAndValidateRetrievalScope(
  lookup: RetrievalScopeLookup,
  input: {
    userId: string;
    documentId?: string | null | undefined;
    documentIds?: string[] | null | undefined;
    documentTargets?:
      Array<{ documentId: string; versionId?: string | null | undefined }> | null | undefined;
    versionId?: string | null | undefined;
  },
): Promise<ValidatedRetrievalScope> {
  const { userId, scope } = parseRetrievalScopeRequest(input);

  if (scope.mode === 'ALL_LATEST') {
    return {
      mode: 'ALL_LATEST',
      userId,
    };
  }

  if (scope.mode === 'DOCUMENTS_VERSIONS') {
    const resolvedTargets = await Promise.all(
      scope.targets.map(async (target) => {
        if (target.versionId) {
          const version = await lookup.findVersionForUser({
            userId,
            documentId: target.documentId,
            versionId: target.versionId,
          });
          if (!version) {
            throw new RetrievalScopeNotFoundError('Document version not found');
          }
          if (version.status !== 'COMPLETED') {
            throw new RetrievalVersionNotReadyError(
              `Document version is in ${version.status} status and cannot be searched`,
            );
          }
          return {
            documentId: version.documentId,
            versionId: version.id,
          };
        }

        const doc = await lookup.findDocumentForUser({
          userId,
          documentId: target.documentId,
        });
        if (!doc) {
          throw new RetrievalScopeNotFoundError('Document not found');
        }
        if (!doc.currentVersionId) {
          throw new RetrievalVersionNotReadyError(
            'Selected document does not have a completed version yet',
          );
        }
        const version = await lookup.findVersionForUser({
          userId,
          documentId: doc.id,
          versionId: doc.currentVersionId,
        });
        if (!version || version.status !== 'COMPLETED') {
          throw new RetrievalVersionNotReadyError(
            'Selected document current version is not completed',
          );
        }
        return {
          documentId: doc.id,
          versionId: version.id,
        };
      }),
    );

    return {
      mode: 'DOCUMENTS_VERSIONS',
      userId,
      targets: resolvedTargets,
    };
  }

  if (scope.mode === 'DOCUMENTS_LATEST') {
    const docs = await Promise.all(
      scope.documentIds.map((documentId) => lookup.findDocumentForUser({ userId, documentId })),
    );
    if (docs.some((doc) => doc === null)) {
      throw new RetrievalScopeNotFoundError('One or more selected documents were not found');
    }
    const readyDocs = docs.filter(
      (doc): doc is { id: string; currentVersionId: string } =>
        doc !== null && doc.currentVersionId !== null,
    );
    if (readyDocs.length === 0) {
      throw new RetrievalVersionNotReadyError(
        'None of the selected documents have a completed version yet',
      );
    }
    return {
      mode: 'DOCUMENTS_LATEST',
      userId,
      documentIds: readyDocs.map((doc) => doc.id),
    };
  }

  if (scope.mode === 'DOCUMENT_LATEST') {
    const doc = await lookup.findDocumentForUser({
      userId,
      documentId: scope.documentId,
    });
    if (!doc) {
      throw new RetrievalScopeNotFoundError('Document not found');
    }
    if (!doc.currentVersionId) {
      throw new RetrievalVersionNotReadyError(
        'Selected document does not have a completed version yet',
      );
    }

    const version = await lookup.findVersionForUser({
      userId,
      documentId: scope.documentId,
      versionId: doc.currentVersionId,
    });
    if (!version || version.status !== 'COMPLETED') {
      throw new RetrievalVersionNotReadyError('Selected document current version is not completed');
    }

    return {
      mode: 'DOCUMENT_LATEST',
      userId,
      documentId: doc.id,
      versionId: version.id,
    };
  }

  const version = await lookup.findVersionForUser({
    userId,
    documentId: scope.documentId,
    versionId: scope.versionId,
  });
  if (!version) {
    throw new RetrievalScopeNotFoundError('Document version not found');
  }
  if (version.status !== 'COMPLETED') {
    throw new RetrievalVersionNotReadyError(
      `Document version is in ${version.status} status and cannot be searched`,
    );
  }

  return {
    mode: 'DOCUMENT_VERSION',
    userId,
    documentId: version.documentId,
    versionId: version.id,
  };
}
