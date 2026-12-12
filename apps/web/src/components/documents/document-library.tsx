'use client';

import type {
  DocumentDetail,
  DocumentSummary,
  DocumentUploadResponse,
  VersionStatusResponse,
} from '@virallens/shared';
import {
  AlertCircle,
  FileText,
  History,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiClientError } from '@/lib/api-client';
import {
  formatFileSize,
  formatTimestamp,
  isTerminalVersionStatus,
} from '@/lib/document-validation';
import {
  getDocumentDetail,
  getVersionStatus,
  listDocuments,
  uploadDocument,
  uploadDocumentVersion,
} from '@/lib/documents-client';
import { useVersionPolling, type PollingBackoffConfig } from '@/lib/use-version-polling';
import { DocumentUploadForm } from './document-upload-form';
import { StatusBadge } from './status-badge';
import { VersionHistoryPanel } from './version-history-panel';

export interface DocumentLibraryProps {
  listDocumentsFn?: typeof listDocuments;
  getDocumentDetailFn?: typeof getDocumentDetail;
  getVersionStatusFn?: typeof getVersionStatus;
  uploadDocumentFn?: typeof uploadDocument;
  uploadVersionFn?: typeof uploadDocumentVersion;
  pollingConfig?: PollingBackoffConfig;
  onStartChat?: (document: DocumentSummary) => void;
}

export function DocumentLibrary({
  listDocumentsFn = listDocuments,
  getDocumentDetailFn = getDocumentDetail,
  getVersionStatusFn = getVersionStatus,
  uploadDocumentFn = uploadDocument,
  uploadVersionFn = uploadDocumentVersion,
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
    router.push(`/chat?documentId=${encodeURIComponent(doc.id)}`);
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
            Upload PDFs, monitor processing status, browse version history, and start scoped chats.
          </p>
        </div>

        <Button
          type="button"
          onClick={() => setUploadTarget(uploadTarget === 'new' ? null : 'new')}
          data-testid="open-upload-button"
        >
          <Plus aria-hidden="true" />
          <span>Upload PDF</span>
        </Button>
      </div>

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
              setUploadTarget({ id: doc.id, title: doc.title });
            }
          }}
          onClose={() => {
            setSelectedDocId(null);
            setSelectedDetail(null);
            setDetailError(null);
          }}
        />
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
        <Card role="status" aria-live="polite" data-testid="library-loading">
          <CardContent className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            <span>Loading your documents...</span>
          </CardContent>
        </Card>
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
        <div className="grid gap-4" data-testid="document-list">
          {filteredDocuments.map((doc) => {
            const current = doc.currentVersion;
            const tracked = getLatestTrackedForDoc(doc.id);
            const showTrackedUpdate =
              tracked && (!current || tracked.versionNumber > current.versionNumber);

            return (
              <Card key={doc.id} data-testid={`document-card-${doc.id}`}>
                <CardContent className="flex flex-col gap-4 pt-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-base font-semibold">{doc.title}</h2>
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
                      <p className="truncate text-xs text-muted-foreground">
                        v{current.versionNumber} · {current.originalFilename} · Uploaded{' '}
                        {formatTimestamp(current.createdAt)} ·{' '}
                        {formatFileSize(current.fileSizeBytes)}
                      </p>
                    ) : tracked ? (
                      <p className="truncate text-xs text-muted-foreground">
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

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleSelectVersions(doc)}
                      data-testid={`view-versions-${doc.id}`}
                    >
                      <History aria-hidden="true" />
                      <span>{selectedDocId === doc.id ? 'Hide versions' : 'Versions'}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setUploadTarget({ id: doc.id, title: doc.title })}
                      data-testid={`upload-version-${doc.id}`}
                    >
                      <Upload aria-hidden="true" />
                      <span>New version</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleStartChat(doc)}
                      disabled={!doc.currentVersionId}
                      title={
                        doc.currentVersionId
                          ? 'Start a chat scoped to this document'
                          : 'Wait until a version finishes processing before chatting'
                      }
                      data-testid={`start-chat-${doc.id}`}
                    >
                      <MessageSquare aria-hidden="true" />
                      <span>Start chat</span>
                    </Button>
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
