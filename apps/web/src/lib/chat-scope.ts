import type { DocumentSummary, DocumentVersion } from '@virallens/shared';

export interface ScopeTarget {
  documentId: string;
  versionId: string | null;
  versionNumber?: number | null;
  title?: string;
}

export interface ScopeState {
  documentId: string | null;
  documentIds?: string[];
  documentTargets?: ScopeTarget[];
  versionId: string | null;
}

export function getSelectedTargets(scope: {
  documentId?: string | null;
  documentIds?: string[] | null;
  documentTargets?: ScopeTarget[] | null;
  versionId?: string | null;
}): ScopeTarget[] {
  if (Array.isArray(scope.documentTargets) && scope.documentTargets.length > 0) {
    const deduped = new Map<string, ScopeTarget>();
    for (const target of scope.documentTargets) {
      if (target.documentId) {
        deduped.set(target.documentId, {
          documentId: target.documentId,
          versionId: target.versionId ?? null,
          ...(target.versionNumber !== undefined ? { versionNumber: target.versionNumber } : {}),
          ...(target.title !== undefined ? { title: target.title } : {}),
        });
      }
    }
    return Array.from(deduped.values());
  }

  if (Array.isArray(scope.documentIds) && scope.documentIds.length > 0) {
    const ids = Array.from(new Set(scope.documentIds.filter(Boolean)));
    return ids.map((id) => ({
      documentId: id,
      versionId: ids.length === 1 ? (scope.versionId ?? null) : null,
    }));
  }

  if (scope.documentId) {
    return [{ documentId: scope.documentId, versionId: scope.versionId ?? null }];
  }

  return [];
}

/**
 * Returns the normalized list of selected document IDs (empty = all documents).
 */
export function getSelectedDocumentIds(scope: {
  documentId?: string | null;
  documentIds?: string[] | null;
  documentTargets?: ScopeTarget[] | null;
}): string[] {
  if (Array.isArray(scope.documentTargets) && scope.documentTargets.length > 0) {
    return Array.from(new Set(scope.documentTargets.map((t) => t.documentId).filter(Boolean)));
  }
  if (Array.isArray(scope.documentIds) && scope.documentIds.length > 0) {
    return Array.from(new Set(scope.documentIds.filter(Boolean)));
  }
  return scope.documentId ? [scope.documentId] : [];
}

/**
 * Normalizes a scope selection into consistent documentId / documentIds / documentTargets / versionId fields.
 */
export function normalizeScopeSelection(selection: {
  documentId?: string | null;
  documentIds?: string[] | null;
  documentTargets?: ScopeTarget[] | null;
  versionId?: string | null;
}): ScopeState {
  const targets = getSelectedTargets(selection);
  if (targets.length === 0) {
    return { documentId: null, documentIds: [], documentTargets: [], versionId: null };
  }
  const documentIds = targets.map((t) => t.documentId);
  if (targets.length > 1) {
    return { documentId: null, documentIds, documentTargets: targets, versionId: null };
  }
  const single = targets[0]!;
  return {
    documentId: single.documentId,
    documentIds,
    documentTargets: targets,
    versionId: single.versionId ?? null,
  };
}

/**
 * Formats a human-readable description of the active retrieval scope for display near the composer.
 */
export function formatActiveScopeLabel(
  scope: ScopeState,
  documents: DocumentSummary[],
  versions: DocumentVersion[],
): string {
  const targets = getSelectedTargets(scope);
  if (targets.length === 0) {
    return 'All documents (latest completed versions)';
  }

  if (targets.length > 1) {
    return `${String(targets.length)} selected documents`;
  }

  const single = targets[0]!;
  const doc = documents.find((item) => item.id === single.documentId);
  const docTitle = single.title ?? doc?.title ?? 'Selected document';

  if (!single.versionId) {
    return `${docTitle} (latest completed version)`;
  }

  const version = versions.find((item) => item.id === single.versionId);
  const versionNumber = single.versionNumber ?? version?.versionNumber;
  if (versionNumber) {
    return `${docTitle} · v${String(versionNumber)} (exact version)`;
  }

  return `${docTitle} (exact version)`;
}

/**
 * Formats a citation's page range for display.
 */
export function formatPageRange(pageStart: number | null, pageEnd: number | null): string {
  if (pageStart === null && pageEnd === null) {
    return 'Page n/a';
  }
  if (pageStart !== null && pageEnd !== null && pageStart !== pageEnd) {
    return `pp. ${String(pageStart)}–${String(pageEnd)}`;
  }
  const singlePage = pageStart ?? pageEnd;
  return `p. ${String(singlePage)}`;
}

const PENDING_CHAT_SCOPE_KEY = 'virallens_pending_chat_scope';

export function writePendingChatScope(target: ScopeTarget): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.setItem(PENDING_CHAT_SCOPE_KEY, JSON.stringify(target));
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

export function readPendingChatScope(): ScopeTarget | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(PENDING_CHAT_SCOPE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<ScopeTarget> | null;
    if (!parsed || typeof parsed.documentId !== 'string' || !parsed.documentId) {
      return null;
    }
    return {
      documentId: parsed.documentId,
      versionId: typeof parsed.versionId === 'string' ? parsed.versionId : null,
      ...(typeof parsed.versionNumber === 'number' ? { versionNumber: parsed.versionNumber } : {}),
      ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
    };
  } catch {
    return null;
  }
}

export function clearPendingChatScope(): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.removeItem(PENDING_CHAT_SCOPE_KEY);
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

export function consumePendingChatScope(): ScopeTarget | null {
  const target = readPendingChatScope();
  if (target) {
    clearPendingChatScope();
  }
  return target;
}
