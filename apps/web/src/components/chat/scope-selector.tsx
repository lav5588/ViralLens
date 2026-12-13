'use client';

import type { DocumentSummary, DocumentVersion } from '@virallens/shared';
import { Check, ChevronRight, Loader2, Plus, Search, X } from 'lucide-react';
import * as React from 'react';
import {
  getSelectedTargets,
  normalizeScopeSelection,
  type ScopeState,
  type ScopeTarget,
} from '@/lib/chat-scope';
import { listDocumentVersions, listDocuments } from '@/lib/documents-client';
import { cn } from 'cn';

interface ScopeSelectorProps {
  documents: DocumentSummary[];
  versions: DocumentVersion[];
  scope: ScopeState;
  isLoadingVersions?: boolean;
  disabled?: boolean;
  onChange: (nextScope: ScopeState) => void;
  listDocumentsFn?: typeof listDocuments;
  listDocumentVersionsFn?: typeof listDocumentVersions;
}

const DOC_PAGE_SIZE = 10;

export function ScopeSelector({
  documents,
  versions,
  scope,
  disabled = false,
  onChange,
  listDocumentsFn = listDocuments,
  listDocumentVersionsFn = listDocumentVersions,
}: ScopeSelectorProps) {
  const [isMenuOpen, setIsMenuOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [paginatedDocs, setPaginatedDocs] = React.useState<DocumentSummary[] | null>(null);
  const [docPage, setDocPage] = React.useState(1);
  const [docTotalPages, setDocTotalPages] = React.useState(1);
  const [isLoadingDocs, setIsLoadingDocs] = React.useState(false);
  const [expandedDocId, setExpandedDocId] = React.useState<string | null>(null);
  const [versionsByDocId, setVersionsByDocId] = React.useState<Record<string, DocumentVersion[]>>(
    {},
  );
  const [loadingVersionsDocId, setLoadingVersionsDocId] = React.useState<string | null>(null);

  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);

  const selectedTargets = React.useMemo(() => getSelectedTargets(scope), [scope]);

  function getDocVersions(docId: string): DocumentVersion[] {
    if (versionsByDocId[docId]) {
      return versionsByDocId[docId];
    }
    if (versions.length > 0 && versions[0]?.documentId === docId) {
      return versions;
    }
    return [];
  }

  React.useEffect(() => {
    if (!isMenuOpen) {
      return;
    }
    searchInputRef.current?.focus();

    function handlePointerDown(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMenuOpen]);

  const fetchDocPage = React.useCallback(
    async (page: number, search: string, append: boolean) => {
      setIsLoadingDocs(true);
      try {
        const res = await listDocumentsFn({
          page,
          limit: DOC_PAGE_SIZE,
          ...(search.trim() ? { search: search.trim() } : {}),
        });
        setPaginatedDocs((prev) => (append && prev ? [...prev, ...res.items] : res.items));
        setDocPage(res.meta.page);
        setDocTotalPages(res.meta.totalPages);
      } catch {
        // Fall back to passed-in documents prop when offline or mocked without listDocumentsFn.
        if (!append) {
          setPaginatedDocs(null);
        }
      } finally {
        setIsLoadingDocs(false);
      }
    },
    [listDocumentsFn],
  );

  React.useEffect(() => {
    if (!isMenuOpen) return;
    const timer = setTimeout(() => {
      void fetchDocPage(1, searchQuery, false);
    }, 120);
    return () => clearTimeout(timer);
  }, [isMenuOpen, searchQuery, fetchDocPage]);

  const visibleDocs = React.useMemo(() => {
    if (paginatedDocs !== null) {
      return paginatedDocs;
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter((doc) => doc.title.toLowerCase().includes(q));
  }, [paginatedDocs, documents, searchQuery]);

  function resolveDocMeta(docId: string): DocumentSummary | undefined {
    return paginatedDocs?.find((d) => d.id === docId) ?? documents.find((d) => d.id === docId);
  }

  function applyTargets(nextTargets: ScopeTarget[]) {
    onChange(normalizeScopeSelection({ documentTargets: nextTargets }));
  }

  function handleSelectAllDocs() {
    applyTargets([]);
    setIsMenuOpen(false);
  }

  function handleRemoveTarget(documentId: string) {
    applyTargets(selectedTargets.filter((t) => t.documentId !== documentId));
  }

  function upsertTarget(next: ScopeTarget) {
    const exists = selectedTargets.some((t) => t.documentId === next.documentId);
    const nextTargets = exists
      ? selectedTargets.map((t) => (t.documentId === next.documentId ? next : t))
      : [...selectedTargets, next];
    applyTargets(nextTargets);
  }

  async function handleDocumentClick(doc: DocumentSummary) {
    let docVersions = versionsByDocId[doc.id];
    if (!docVersions && versions.length > 0 && versions[0]?.documentId === doc.id) {
      docVersions = versions;
    }
    if (!docVersions) {
      setLoadingVersionsDocId(doc.id);
      try {
        const res = await listDocumentVersionsFn(doc.id, { page: 1, limit: 100 });
        docVersions = res.items;
        setVersionsByDocId((prev) => ({ ...prev, [doc.id]: res.items }));
      } catch {
        docVersions = doc.currentVersion ? [doc.currentVersion] : [];
      } finally {
        setLoadingVersionsDocId(null);
      }
    }

    const completed = docVersions.filter((v) => v.status === 'COMPLETED');
    if (completed.length > 1) {
      setExpandedDocId((prev) => (prev === doc.id ? null : doc.id));
      return;
    }

    // Single version (or still processing): toggle selection directly.
    const alreadySelected = selectedTargets.some((t) => t.documentId === doc.id);
    if (alreadySelected) {
      handleRemoveTarget(doc.id);
      return;
    }

    const singleVersion = completed[0] ?? doc.currentVersion ?? null;
    upsertTarget({
      documentId: doc.id,
      versionId: singleVersion?.id ?? doc.currentVersionId ?? null,
      versionNumber: singleVersion?.versionNumber ?? null,
      title: doc.title,
    });
  }

  function handleSelectVersion(doc: DocumentSummary, version: DocumentVersion) {
    upsertTarget({
      documentId: doc.id,
      versionId: version.id,
      versionNumber: version.versionNumber,
      title: doc.title,
    });
  }

  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-1.5"
      data-testid="scope-selector"
      role="group"
      aria-label="Retrieval scope selector"
    >
      <div ref={menuRef} className="relative flex items-center">
        <button
          type="button"
          disabled={disabled}
          aria-label="Add document scope"
          aria-haspopup="dialog"
          aria-expanded={isMenuOpen}
          data-testid="chat-scope-add-trigger"
          onClick={() => setIsMenuOpen((prev) => !prev)}
          title="Select documents and versions"
          className={cn(
            'inline-flex size-7 items-center justify-center rounded-md border border-input bg-muted/60 text-foreground transition-colors outline-none',
            'hover:bg-muted focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40',
            'disabled:pointer-events-none disabled:opacity-50',
          )}
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </button>

        {isMenuOpen ? (
          <div
            role="dialog"
            aria-label="Select documents and versions"
            data-testid="chat-scope-document-menu"
            className="absolute bottom-full left-0 z-30 mb-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-lg border bg-popover p-2 text-popover-foreground shadow-lg"
          >
            <div className="relative mb-2">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search documents..."
                aria-label="Search documents"
                data-testid="scope-doc-search"
                className="h-8 w-full rounded-md border border-input bg-background pr-2.5 pl-8 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
              />
            </div>

            {selectedTargets.length > 0 ? (
              <button
                type="button"
                data-testid="scope-doc-option-all"
                onClick={handleSelectAllDocs}
                className="mb-1.5 flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span>All docs (reset selection)</span>
              </button>
            ) : null}

            <div className="max-h-60 space-y-0.5 overflow-y-auto">
              {visibleDocs.length === 0 && !isLoadingDocs ? (
                <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                  No documents found.
                </p>
              ) : (
                visibleDocs.map((doc) => {
                  const selectedTarget = selectedTargets.find((t) => t.documentId === doc.id);
                  const cachedVersions = getDocVersions(doc.id);
                  const completedVersions = cachedVersions.filter((v) => v.status === 'COMPLETED');
                  const isExpanded = expandedDocId === doc.id;
                  const isLoadingThisDoc = loadingVersionsDocId === doc.id;

                  return (
                    <div key={doc.id} className="rounded-md">
                      <button
                        type="button"
                        data-testid={`scope-doc-option-${doc.id}`}
                        onClick={() => void handleDocumentClick(doc)}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors outline-none',
                          'hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent',
                          selectedTarget ? 'font-medium text-foreground' : 'text-foreground',
                        )}
                      >
                        <span
                          className={cn(
                            'flex size-3.5 shrink-0 items-center justify-center rounded border',
                            selectedTarget
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-input',
                          )}
                          aria-hidden="true"
                        >
                          {selectedTarget ? <Check className="size-2.5" /> : null}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{doc.title}</span>
                        {isLoadingThisDoc ? (
                          <Loader2
                            className="size-3 shrink-0 animate-spin text-muted-foreground"
                            aria-hidden="true"
                          />
                        ) : (
                          <ChevronRight
                            className={cn(
                              'size-3.5 shrink-0 text-muted-foreground transition-transform',
                              isExpanded ? 'rotate-90' : '',
                            )}
                            aria-hidden="true"
                          />
                        )}
                      </button>

                      {isExpanded && completedVersions.length > 0 ? (
                        <div
                          className="mt-0.5 mb-1 ml-5 space-y-0.5 border-l pl-2"
                          data-testid={`scope-doc-versions-${doc.id}`}
                        >
                          {completedVersions.map((version) => {
                            const isCurrent = doc.currentVersionId === version.id;
                            const isVersionSelected =
                              selectedTarget?.versionId === version.id ||
                              (selectedTarget && !selectedTarget.versionId && isCurrent);

                            return (
                              <button
                                key={version.id}
                                type="button"
                                data-testid={`scope-version-option-${version.id}`}
                                onClick={() => handleSelectVersion(doc, version)}
                                className={cn(
                                  'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] transition-colors outline-none',
                                  'hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent',
                                  isVersionSelected
                                    ? 'bg-primary/10 font-medium text-primary'
                                    : 'text-muted-foreground',
                                )}
                              >
                                <span className="truncate">
                                  v{version.versionNumber}
                                  {isCurrent ? ' (Latest)' : ''} · {version.originalFilename}
                                </span>
                                {isVersionSelected ? (
                                  <Check className="size-3 shrink-0" aria-hidden="true" />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}

              {isLoadingDocs ? (
                <div className="flex items-center justify-center py-2 text-xs text-muted-foreground">
                  <Loader2 className="mr-1.5 size-3 animate-spin" aria-hidden="true" />
                  <span>Loading...</span>
                </div>
              ) : null}

              {paginatedDocs !== null && docPage < docTotalPages && !isLoadingDocs ? (
                <button
                  type="button"
                  data-testid="scope-doc-load-more"
                  onClick={() => void fetchDocPage(docPage + 1, searchQuery, true)}
                  className="mt-1 w-full rounded-md border py-1 text-center text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  Load more documents
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {selectedTargets.length === 0 ? (
        <span
          data-testid="scope-all-docs-badge"
          className="inline-flex h-7 items-center rounded-md border border-dashed border-input bg-muted/40 px-2 text-[11px] font-medium text-muted-foreground"
        >
          All docs (latest)
        </span>
      ) : (
        selectedTargets.map((target) => {
          const doc = resolveDocMeta(target.documentId);
          const title = target.title ?? doc?.title ?? 'Document';
          const cachedVersions = getDocVersions(target.documentId);
          const matchedVersion = target.versionId
            ? cachedVersions.find((v) => v.id === target.versionId)
            : undefined;
          const versionNum =
            target.versionNumber ??
            matchedVersion?.versionNumber ??
            doc?.currentVersion?.versionNumber ??
            null;

          return (
            <span
              key={target.documentId}
              data-testid={`scope-chip-${target.documentId}`}
              className="inline-flex h-7 max-w-[200px] items-center gap-1 rounded-md border border-primary/25 bg-primary/10 px-2 text-[11px] font-medium text-foreground"
            >
              <span className="truncate" title={title}>
                {title}
              </span>
              <span className="shrink-0 text-primary">
                {versionNum !== null ? `v${String(versionNum)}` : 'latest'}
              </span>
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove ${title}`}
                data-testid={`scope-remove-${target.documentId}`}
                onClick={() => handleRemoveTarget(target.documentId)}
                className="ml-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-primary/20 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </span>
          );
        })
      )}
    </div>
  );
}
