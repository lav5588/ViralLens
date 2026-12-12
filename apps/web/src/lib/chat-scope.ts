import type { DocumentSummary, DocumentVersion } from '@virallens/shared';

export interface ScopeState {
  documentId: string | null;
  versionId: string | null;
}

/**
 * Enforces the product invariant: selecting a version without a document is invalid.
 */
export function normalizeScopeSelection(selection: {
  documentId?: string | null;
  versionId?: string | null;
}): ScopeState {
  const documentId = selection.documentId ? selection.documentId : null;
  if (!documentId) {
    return { documentId: null, versionId: null };
  }
  const versionId = selection.versionId ? selection.versionId : null;
  return { documentId, versionId };
}

/**
 * Formats a human-readable description of the active retrieval scope for display near the composer.
 */
export function formatActiveScopeLabel(
  scope: ScopeState,
  documents: DocumentSummary[],
  versions: DocumentVersion[],
): string {
  if (!scope.documentId) {
    return 'All documents (latest completed versions)';
  }

  const doc = documents.find((item) => item.id === scope.documentId);
  const docTitle = doc ? doc.title : 'Selected document';

  if (!scope.versionId) {
    return `${docTitle} (latest completed version)`;
  }

  const version = versions.find((item) => item.id === scope.versionId);
  if (version) {
    return `${docTitle} · v${String(version.versionNumber)} (exact version)`;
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
