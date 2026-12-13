'use client';

import type {
  DocumentDetail,
  DocumentSummary,
  DocumentUploadResponse,
  VersionStatusResponse,
} from '@virallens/shared';
import {
  AlertCircle,
  Check,
  ExternalLink,
  FileText,
  History,
  Loader2,
  MessageSquare,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError, getApiBaseUrl } from '@/lib/api-client';
import { writePendingChatScope } from '@/lib/chat-scope';
import {
  formatFileSize,
  formatTimestamp,
  isTerminalVersionStatus,
} from '@/lib/document-validation';
import {
  deleteDocument,
  deleteDocumentVersion,
  getDocumentDetail,
  getVersionStatus,
  listDocuments,
  updateDocumentTitle,
  uploadDocument,
  uploadDocumentVersion,
} from '@/lib/documents-client';
import { useVersionPolling, type PollingBackoffConfig } from '@/lib/use-version-polling';
import { DocumentTypeIcon } from './document-type-icon';
import { DocumentUploadForm } from './document-upload-form';
import { StatusBadge } from './status-badge';
import { VersionHistoryPanel } from './version-history-panel';

export interface DocumentLibraryProps {
  listDocumentsFn?: typeof listDocuments;
  getDocumentDetailFn?: typeof getDocumentDetail;
  getVersionStatusFn?: typeof getVersionStatus;
  uploadDocumentFn?: typeof uploadDocument;
  uploadVersionFn?: typeof uploadDocumentVersion;
  updateDocumentTitleFn?: typeof updateDocumentTitle;
  deleteDocumentFn?: typeof deleteDocument;
  deleteVersionFn?: typeof deleteDocumentVersion;
  pollingConfig?: PollingBackoffConfig;
  onStartChat?: (document: DocumentSummary) => void;
}

export function DocumentLibrary({
  listDocumentsFn = listDocuments,
  getDocumentDetailFn = getDocumentDetail,
  getVersionStatusFn = getVersionStatus,
  uploadDocumentFn = uploadDocument,
  uploadVersionFn = uploadDocumentVersion,
  updateDocumentTitleFn = updateDocumentTitle,
  deleteDocumentFn = deleteDocument,
  deleteVersionFn = deleteDocumentVersion,
  pollingConfig,
  onStartChat,
}: DocumentLibraryProps) {
  const router = useRouter();
  const [documents, setDocuments] = React.useState<DocumentSummary[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [searchQuery, setSearchQuery] = React.useState('');

  // Upload form state: null = closed, 'new' = new document, or { id, title } = new version
  const [uploadTarget, setUploadTarget] = React.useState<
    'new' | { id: string; title: string } | null
  >(null);

  // Selected document for version history inspection
  const [selectedDocId, setSelectedDocId] = React.useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = React.useState<DocumentDetail | null>(null);
  const [isDetailLoading, setIsDetailLoading] = React.useState(false);
  const [detailError, setDetailError] = React.useState<string | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = React.useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = React.useState<string | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = React.useState<string | null>(null);
  const [editingDocId, setEditingDocId] = React.useState<string | null>(null);
  const [editingTitle, setEditingTitle] = React.useState('');
  const [savingTitleDocId, setSavingTitleDocId] = React.useState<string | null>(null);
  const [editTitleError, setEditTitleError] = React.useState<string | null>(null);
  const [openMenuDocId, setOpenMenuDocId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!openMenuDocId) {
      return;
    }
    function handlePointerDown(event: MouseEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-doc-menu]')) {
        return;
      }
      setOpenMenuDocId(null);
      setConfirmDeleteDocId(null);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpenMenuDocId(null);
        setConfirmDeleteDocId(null);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuDocId]);

  // Track recently uploaded or in-flight version statuses keyed by versionId
  const [trackedVersions, setTrackedVersions] = React.useState<
    Record<
      string,
      {
        documentId: string;
        status: VersionStatusResponse['status'];
        versionNumber: number;
        originalFilename?: string;
        createdAt?: string;
        fileSizeBytes?: number;
        errorMessage?: string | null;
      }
    >
  >({});

  const fetchLibrary = React.useCallback(async () => {
    try {
      const response = await listDocumentsFn({ page: 1, limit: 50 });
      setDocuments(response.items);
      setLoadError(null);
    } catch (error) {
      setLoadError(
        error instanceof ApiClientError
          ? error.message
          : 'Unable to load your documents. Please try again.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [listDocumentsFn]);

  const loadLibrary = React.useCallback(() => {
    setIsLoading(true);
    setLoadError(null);
    void fetchLibrary();
  }, [fetchLibrary]);

  const loadDetail = React.useCallback(
    async (documentId: string) => {
      setIsDetailLoading(true);
      setDetailError(null);
      try {
        const detail = await getDocumentDetailFn(documentId);
        setSelectedDetail(detail);
      } catch (error) {
        setDetailError(
          error instanceof ApiClientError
            ? error.message
            : 'Unable to load version history. Please try again.',
        );
      } finally {
        setIsDetailLoading(false);
      }
    },
    [getDocumentDetailFn],
  );

  React.useEffect(() => {
    let active = true;
    listDocumentsFn({ page: 1, limit: 50 })
      .then((response) => {
        if (!active) return;
        setDocuments(response.items);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError(
          error instanceof ApiClientError
            ? error.message
            : 'Unable to load your documents. Please try again.',
        );
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [listDocumentsFn]);

  // Collect all non-terminal version IDs from tracked uploads, loaded documents, and open detail
  const pollingVersionIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const [versionId, info] of Object.entries(trackedVersions)) {
      if (!isTerminalVersionStatus(info.status)) {
        ids.add(versionId);
      }
    }
    for (const doc of documents) {
      if (doc.currentVersion && !isTerminalVersionStatus(doc.currentVersion.status)) {
        ids.add(doc.currentVersion.id);
      }
    }
    if (selectedDetail) {
      for (const version of selectedDetail.versions) {
        if (!isTerminalVersionStatus(version.status)) {
          ids.add(version.id);
        }
      }
    }
    return Array.from(ids);
  }, [documents, selectedDetail, trackedVersions]);

  const handleStatusUpdate = React.useCallback((statusUpdate: VersionStatusResponse) => {
    setTrackedVersions((prev) => {
      const existing = prev[statusUpdate.versionId];
      return {
        ...prev,
        [statusUpdate.versionId]: {
          ...existing,
          documentId: statusUpdate.documentId,
          status: statusUpdate.status,
          versionNumber: statusUpdate.versionNumber,
          errorMessage: statusUpdate.errorMessage,
        },
      };
    });

    setSelectedDetail((prev) => {
      if (!prev || prev.id !== statusUpdate.documentId) {
        return prev;
      }
      return {
        ...prev,
        versions: prev.versions.map((v) =>
          v.id === statusUpdate.versionId
            ? {
                ...v,
                status: statusUpdate.status,
                pageCount: statusUpdate.pageCount,
                errorMessage: statusUpdate.errorMessage,
                processedAt: statusUpdate.processedAt,
              }
            : v,
        ),
      };
    });
  }, []);

  const handleTerminalStatus = React.useCallback(
    (statusUpdate: VersionStatusResponse) => {
      // Refresh authoritative document summary (e.g. updated currentVersionId on COMPLETED,
      // or preserved previous currentVersionId on FAILED).
      void listDocumentsFn({ page: 1, limit: 50 })
        .then((res) => setDocuments(res.items))
        .catch(() => {
          // Keep existing state if background refresh fails
        });

      if (selectedDocId === statusUpdate.documentId) {
        void loadDetail(statusUpdate.documentId);
      }
    },
    [listDocumentsFn, loadDetail, selectedDocId],
  );

  useVersionPolling({
    versionIds: pollingVersionIds,
    onStatusUpdate: handleStatusUpdate,
    onTerminalStatus: handleTerminalStatus,
    fetchStatus: getVersionStatusFn,
    ...pollingConfig,
  });

  function handleUploadSuccess(response: DocumentUploadResponse) {
    setUploadTarget(null);

    setTrackedVersions((prev) => ({
      ...prev,
      [response.version.id]: {
        documentId: response.document.id,
        status: response.version.status,
        versionNumber: response.version.versionNumber,
        originalFilename: response.version.originalFilename,
        createdAt: response.version.createdAt,
        fileSizeBytes: response.version.fileSizeBytes,
        errorMessage: response.version.errorMessage,
      },
    }));

    setDocuments((prev) => {
      const exists = prev.some((d) => d.id === response.document.id);
      if (!exists) {
        return [response.document, ...prev];
      }
      return prev.map((d) => (d.id === response.document.id ? response.document : d));
    });

    if (selectedDocId === response.document.id) {
      void loadDetail(response.document.id);
    }
  }

  function handleSelectVersions(doc: DocumentSummary) {
    if (selectedDocId === doc.id) {
      setSelectedDocId(null);
      setSelectedDetail(null);
      setDetailError(null);
      return;
    }
    setSelectedDocId(doc.id);
    void loadDetail(doc.id);
  }

  function handleStartChat(doc: DocumentSummary) {
    if (onStartChat) {
      onStartChat(doc);
      return;
    }
    writePendingChatScope({
      documentId: doc.id,
      versionId: doc.currentVersionId ?? null,
      versionNumber: doc.currentVersion?.versionNumber ?? null,
      title: doc.title,
    });
    router.push('/chat');
  }

  async function handleDeleteDocument(doc: DocumentSummary) {
    setDeletingDocId(doc.id);
    setDeleteError(null);
    setDeleteNotice(null);
    try {
      const result = await deleteDocumentFn(doc.id);
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
      setConfirmDeleteDocId(null);
      if (selectedDocId === doc.id) {
        setSelectedDocId(null);
        setSelectedDetail(null);
        setDetailError(null);
      }
      if (typeof uploadTarget === 'object' && uploadTarget?.id === doc.id) {
        setUploadTarget(null);
      }
      if (result.storageObjectsPendingCleanup) {
        setDeleteNotice(
          `Deleted "${doc.title}" from your library. Object storage cleanup is pending retry (${result.lastError ?? 'scheduled'}).`,
        );
      } else {
        setDeleteNotice(`Deleted "${doc.title}" and cleaned up all stored files.`);
      }
    } catch (error) {
      setDeleteError(
        error instanceof ApiClientError
          ? error.message
          : 'Unable to delete the document. Please try again.',
      );
    } finally {
      setDeletingDocId(null);
    }
  }

  function startEditingTitle(doc: DocumentSummary) {
    setEditingDocId(doc.id);
    setEditingTitle(doc.title);
    setEditTitleError(null);
  }

  async function handleSaveTitle(docId: string) {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setEditTitleError('Document title cannot be empty.');
      return;
    }
    setSavingTitleDocId(docId);
    setEditTitleError(null);
    try {
      const updated = await updateDocumentTitleFn(docId, { title: trimmed });
      setDocuments((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setSelectedDetail((prev) =>
        prev && prev.id === updated.id ? { ...prev, title: updated.title } : prev,
      );
      setEditingDocId(null);
      setEditingTitle('');
    } catch (error) {
      setEditTitleError(
        error instanceof ApiClientError
          ? error.message
          : 'Unable to update document title. Please try again.',
      );
    } finally {
      setSavingTitleDocId(null);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredDocuments = React.useMemo(() => {
    if (!normalizedQuery) {
      return documents;
    }
    return documents.filter((doc) => {
      const matchesTitle = doc.title.toLowerCase().includes(normalizedQuery);
      const matchesFilename = doc.currentVersion?.originalFilename
        .toLowerCase()
        .includes(normalizedQuery);
      return Boolean(matchesTitle || matchesFilename);
    });
  }, [documents, normalizedQuery]);

  // Helper to find latest tracked version for a document (useful while v2+ is processing)
  function getLatestTrackedForDoc(docId: string) {
    const entries = Object.entries(trackedVersions).filter(([, v]) => v.documentId === docId);
    if (entries.length === 0) {
      return null;
    }
    entries.sort((a, b) => b[1].versionNumber - a[1].versionNumber);
    return entries[0]![1];
  }

  return (
    <div className="space-y-6" data-testid="document-library">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Document library</h1>
          <p className="text-sm text-muted-foreground">
            Upload PDF, TXT, DOC, or DOCX files, monitor processing status, browse version history,
            and start scoped chats.
          </p>
        </div>

        <Button
          type="button"
          onClick={() => setUploadTarget(uploadTarget === 'new' ? null : 'new')}
          data-testid="open-upload-button"
        >
          <Plus aria-hidden="true" />
          <span>Upload file</span>
        </Button>
      </div>

      {deleteError && (
        <Alert variant="destructive" data-testid="delete-document-error">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>Unable to delete document</AlertTitle>
          <AlertDescription>{deleteError}</AlertDescription>
        </Alert>
      )}

      {deleteNotice && (
        <Alert data-testid="delete-document-notice">
          <AlertTitle>Document deleted</AlertTitle>
          <AlertDescription>{deleteNotice}</AlertDescription>
        </Alert>
      )}

      {uploadTarget && (
        <DocumentUploadForm
          targetDocument={uploadTarget === 'new' ? null : uploadTarget}
          onSuccess={handleUploadSuccess}
          onCancel={() => setUploadTarget(null)}
          uploadDocumentFn={uploadDocumentFn}
          uploadVersionFn={uploadVersionFn}
        />
      )}

      {selectedDocId && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50"
            onClick={() => {
              setSelectedDocId(null);
              setSelectedDetail(null);
              setDetailError(null);
            }}
            aria-hidden="true"
          />
          <VersionHistoryPanel
            documentTitle={
              selectedDetail?.title ??
              documents.find((d) => d.id === selectedDocId)?.title ??
              'Document'
            }
            versions={selectedDetail?.versions ?? []}
            currentVersionId={selectedDetail?.currentVersionId ?? null}
            isLoading={isDetailLoading}
            error={detailError}
            onRetry={() => void loadDetail(selectedDocId)}
            onUploadNewVersion={() => {
              const doc = documents.find((d) => d.id === selectedDocId);
              if (doc) {
                setSelectedDocId(null);
                setSelectedDetail(null);
                setDetailError(null);
                setUploadTarget({ id: doc.id, title: doc.title });
              }
            }}
            onDeleteVersion={async (versionId) => {
              await deleteVersionFn(versionId);
              await Promise.all([
                loadDetail(selectedDocId),
                listDocumentsFn({ page: 1, limit: 50 }).then((res) => setDocuments(res.items)),
              ]);
            }}
            onClose={() => {
              setSelectedDocId(null);
              setSelectedDetail(null);
              setDetailError(null);
            }}
          />
        </>
      )}

      {documents.length > 0 && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search documents by title or filename..."
            aria-label="Search documents"
            className="pl-9"
            data-testid="document-search-input"
          />
        </div>
      )}

      {isLoading ? (
        <div
          className="flex flex-wrap gap-4"
          role="status"
          aria-live="polite"
          data-testid="library-loading"
        >
          <span className="sr-only">Loading your documents...</span>
          {[0, 1, 2, 3].map((idx) => (
            <Card key={idx} className="w-full py-4 md:w-[calc(50%-0.5rem)]">
              <CardContent className="flex flex-row items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-5 w-40" />
                    <Skeleton className="h-5 w-16 rounded-full" />
                  </div>
                  <Skeleton className="h-3.5 w-56 max-w-full" />
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Skeleton className="h-8 w-8 rounded-md" />
                  <Skeleton className="h-8 w-8 rounded-md" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : loadError ? (
        <Alert variant="destructive" data-testid="library-error">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>Unable to load documents</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{loadError}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadLibrary()}>
              <RefreshCw aria-hidden="true" />
              <span>Try again</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : documents.length === 0 ? (
        <Card data-testid="library-empty">
          <CardHeader className="items-center text-center">
            <FileText className="mb-2 size-8 text-muted-foreground" aria-hidden="true" />
            <CardTitle className="text-base">No documents yet</CardTitle>
            <CardDescription>
              Upload your first PDF to start indexing content and asking grounded questions.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button type="button" onClick={() => setUploadTarget('new')}>
              <Upload aria-hidden="true" />
              <span>Upload your first PDF</span>
            </Button>
          </CardContent>
        </Card>
      ) : filteredDocuments.length === 0 ? (
        <Card data-testid="library-no-results">
          <CardHeader className="items-center text-center">
            <Search className="mb-2 size-6 text-muted-foreground" aria-hidden="true" />
            <CardTitle className="text-base">No matching documents</CardTitle>
            <CardDescription>
              No documents matched &ldquo;{searchQuery.trim()}&rdquo;.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button type="button" variant="outline" onClick={() => setSearchQuery('')}>
              Clear search
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-wrap gap-4" data-testid="document-list">
          {filteredDocuments.map((doc) => {
            const current = doc.currentVersion;
            const tracked = getLatestTrackedForDoc(doc.id);
            const showTrackedUpdate =
              tracked && (!current || tracked.versionNumber > current.versionNumber);

            return (
              <Card
                key={doc.id}
                className="w-full py-4 md:w-[calc(50%-0.5rem)]"
                data-testid={`document-card-${doc.id}`}
              >
                <CardContent className="flex flex-row items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {editingDocId === doc.id ? (
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            void handleSaveTitle(doc.id);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-1.5"
                        >
                          <Input
                            value={editingTitle}
                            onChange={(event) => setEditingTitle(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape') {
                                setEditingDocId(null);
                                setEditTitleError(null);
                              }
                            }}
                            aria-label="Document title"
                            disabled={savingTitleDocId === doc.id}
                            autoFocus
                            data-testid={`edit-title-input-${doc.id}`}
                            className="h-7 min-w-0 max-w-xs text-sm"
                          />
                          <Button
                            type="submit"
                            variant="ghost"
                            size="icon-xs"
                            disabled={savingTitleDocId === doc.id}
                            aria-label="Save title"
                            data-testid={`save-title-${doc.id}`}
                          >
                            <Check className="size-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            disabled={savingTitleDocId === doc.id}
                            onClick={() => {
                              setEditingDocId(null);
                              setEditTitleError(null);
                            }}
                            aria-label="Cancel title edit"
                          >
                            <X className="size-3.5" aria-hidden="true" />
                          </Button>
                        </form>
                      ) : (
                        <>
                          <DocumentTypeIcon
                            mimeType={current?.mimeType}
                            filename={current?.originalFilename ?? tracked?.originalFilename}
                          />
                          <h2 className="truncate text-base font-semibold">{doc.title}</h2>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="shrink-0"
                            onClick={() => startEditingTitle(doc)}
                            aria-label={`Edit title for ${doc.title}`}
                            title="Edit title"
                            data-testid={`edit-title-${doc.id}`}
                          >
                            <Pencil className="size-3" aria-hidden="true" />
                          </Button>
                        </>
                      )}
                    </div>

                    {editingDocId === doc.id && editTitleError ? (
                      <p className="text-xs text-destructive" role="alert">
                        {editTitleError}
                      </p>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                      {current &&
                        doc.currentVersionId === current.id &&
                        current.status === 'COMPLETED' && (
                          <Badge variant="default" data-testid={`doc-current-badge-${doc.id}`}>
                            Current v{current.versionNumber}
                          </Badge>
                        )}
                      {current ? (
                        <StatusBadge status={current.status} />
                      ) : tracked ? (
                        <StatusBadge status={tracked.status} />
                      ) : (
                        <Badge variant="secondary">No processed version</Badge>
                      )}
                    </div>

                    {current ? (
                      <p className="text-xs text-muted-foreground break-words">
                        v{current.versionNumber} · {current.originalFilename} · Uploaded{' '}
                        {formatTimestamp(current.createdAt)} ·{' '}
                        {formatFileSize(current.fileSizeBytes)}
                      </p>
                    ) : tracked ? (
                      <p className="text-xs text-muted-foreground break-words">
                        v{tracked.versionNumber}
                        {tracked.originalFilename ? ` · ${tracked.originalFilename}` : ''}
                        {tracked.createdAt
                          ? ` · Uploaded ${formatTimestamp(tracked.createdAt)}`
                          : ''}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Created {formatTimestamp(doc.createdAt)}
                      </p>
                    )}

                    {showTrackedUpdate && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
                        <span>Latest upload: v{tracked.versionNumber}</span>
                        <StatusBadge status={tracked.status} />
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="icon-sm"
                      onClick={() => handleStartChat(doc)}
                      disabled={!doc.currentVersionId || deletingDocId === doc.id}
                      aria-label={`Start chat for ${doc.title}`}
                      title={
                        doc.currentVersionId
                          ? 'Start a chat scoped to this document'
                          : 'Wait until a version finishes processing before chatting'
                      }
                      data-testid={`start-chat-${doc.id}`}
                    >
                      <MessageSquare className="size-4" aria-hidden="true" />
                    </Button>

                    <div className="relative" data-doc-menu>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Actions for ${doc.title}`}
                        aria-haspopup="menu"
                        aria-expanded={openMenuDocId === doc.id}
                        data-testid={`doc-actions-menu-${doc.id}`}
                        onClick={() => {
                          setOpenMenuDocId((prev) => (prev === doc.id ? null : doc.id));
                          setConfirmDeleteDocId(null);
                        }}
                      >
                        <MoreVertical className="size-4" aria-hidden="true" />
                      </Button>

                      {openMenuDocId === doc.id ? (
                        <div
                          role="menu"
                          aria-label={`Actions for ${doc.title}`}
                          className="absolute top-full right-0 z-30 mt-1.5 w-52 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
                        >
                          {doc.currentVersionId ? (
                            <a
                              role="menuitem"
                              href={`${getApiBaseUrl()}/api/versions/${encodeURIComponent(doc.currentVersionId)}/file`}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid={`open-file-${doc.id}`}
                              onClick={() => setOpenMenuDocId(null)}
                              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                            >
                              <ExternalLink className="size-3.5" aria-hidden="true" />
                              <span>Open file</span>
                            </a>
                          ) : null}

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              handleSelectVersions(doc);
                              setOpenMenuDocId(null);
                            }}
                            data-testid={`view-versions-${doc.id}`}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                          >
                            <History className="size-3.5" aria-hidden="true" />
                            <span>{selectedDocId === doc.id ? 'Hide versions' : 'Versions'}</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setUploadTarget({ id: doc.id, title: doc.title });
                              setOpenMenuDocId(null);
                            }}
                            data-testid={`upload-version-${doc.id}`}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                          >
                            <Upload className="size-3.5" aria-hidden="true" />
                            <span>New version</span>
                          </button>

                          <div className="my-1 border-t" />

                          {confirmDeleteDocId === doc.id ? (
                            <div
                              className="flex items-center gap-1.5 px-1.5 py-1"
                              data-testid={`delete-confirm-${doc.id}`}
                            >
                              <Button
                                type="button"
                                variant="destructive"
                                size="xs"
                                className="flex-1"
                                onClick={() => void handleDeleteDocument(doc)}
                                disabled={deletingDocId === doc.id}
                                aria-busy={deletingDocId === doc.id}
                                data-testid={`confirm-delete-${doc.id}`}
                              >
                                {deletingDocId === doc.id ? (
                                  <Loader2 className="animate-spin" aria-hidden="true" />
                                ) : (
                                  <Trash2 aria-hidden="true" />
                                )}
                                <span>{deletingDocId === doc.id ? 'Deleting...' : 'Confirm'}</span>
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() => setConfirmDeleteDocId(null)}
                                disabled={deletingDocId === doc.id}
                                data-testid={`cancel-delete-${doc.id}`}
                              >
                                Cancel
                              </Button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setConfirmDeleteDocId(doc.id);
                                setDeleteError(null);
                              }}
                              disabled={deletingDocId === doc.id}
                              data-testid={`delete-document-${doc.id}`}
                              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-destructive transition-colors hover:bg-destructive/10 focus-visible:bg-destructive/10 focus-visible:outline-none disabled:opacity-50"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
