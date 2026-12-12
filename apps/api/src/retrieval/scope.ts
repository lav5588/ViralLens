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
      mode: 'DOCUMENT_VERSION';
      userId: string;
      documentId: string;
      versionId: string;
    };

/**
 * Pure structural scope resolver that enforces product scope rules before any DB query:
 * - Rejects `versionId` without `documentId`.
 * - Validates UUID format for `userId`, `documentId`, and `versionId`.
 */
export function parseRetrievalScopeRequest(input: {
  userId: string;
  documentId?: string | null | undefined;
  versionId?: string | null | undefined;
}): { userId: string; scope: ResolvedChatScope } {
  const userIdParsed = uuidSchema.safeParse(input.userId);
  if (!userIdParsed.success) {
    throw new InvalidRetrievalScopeError('Authenticated userId must be a valid UUID');
  }

  const selection: ChatScopeSelection = {
    documentId: input.documentId ?? null,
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
