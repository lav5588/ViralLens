'use client';

import type { DocumentVersion } from '@virallens/shared';
import { AlertCircle, ExternalLink, History, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import * as React from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { getApiBaseUrl } from '@/lib/api-client';
import { formatFileSize, formatTimestamp } from '@/lib/document-validation';
import { cn } from 'cn';
import { StatusBadge } from './status-badge';

export interface VersionHistoryPanelProps {
  documentTitle: string;
  versions: DocumentVersion[];
  currentVersionId: string | null;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onUploadNewVersion: () => void;
  onDeleteVersion?: (versionId: string) => Promise<void> | void;
  onClose?: () => void;
}

export function VersionHistoryPanel({
  documentTitle,
  versions,
  currentVersionId,
  isLoading,
  error,
  onRetry,
  onUploadNewVersion,
  onDeleteVersion,
  onClose,
}: VersionHistoryPanelProps) {
  const sortedVersions = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);
  const [confirmDeleteVersionId, setConfirmDeleteVersionId] = React.useState<string | null>(null);
  const [deletingVersionId, setDeletingVersionId] = React.useState<string | null>(null);
  const [deleteVersionError, setDeleteVersionError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!onClose) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose?.();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <aside
      aria-label={`Version history for ${documentTitle}`}
      data-testid="version-history-panel"
      className="fixed inset-y-0 right-0 z-50 flex min-h-0 w-full max-w-lg flex-col border-l bg-card text-card-foreground shadow-xl"
    >
      <div className="flex flex-row items-start justify-between gap-4 border-b p-5">
        <div className="min-w-0 space-y-1">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <History className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">Version history: {documentTitle}</span>
          </h2>
          <p className="text-xs text-muted-foreground">
            The latest successfully processed version is marked as current. Historical versions can
            be selected from the chat scope selector.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onUploadNewVersion}>
            <Upload aria-hidden="true" />
            <span>Upload new version</span>
          </Button>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close version history"
            >
              <X aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {deleteVersionError ? (
          <Alert variant="destructive" className="mb-3" data-testid="delete-version-error">
            <AlertCircle aria-hidden="true" />
            <AlertTitle>Unable to delete version</AlertTitle>
            <AlertDescription>{deleteVersionError}</AlertDescription>
          </Alert>
        ) : null}

        {isLoading ? (
          <div className="space-y-3" role="status" aria-live="polite">
            <span className="sr-only">Loading version history...</span>
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-4 w-8" />
                    <Skeleton className="h-4 w-36" />
                  </div>
                  <Skeleton className="h-5 w-20 rounded-full" />
                </div>
                <Skeleton className="h-3 w-48" />
              </div>
            ))}
          </div>
        ) : error ? (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertTitle>Unable to load version history</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{error}</span>
              <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                <RefreshCw aria-hidden="true" />
                <span>Try again</span>
              </Button>
            </AlertDescription>
          </Alert>
        ) : sortedVersions.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">No versions found for this document.</p>
        ) : (
          <ul className="divide-y rounded-lg border" data-testid="version-history-list">
            {sortedVersions.map((version) => {
              const isCurrent =
                currentVersionId !== null &&
                version.id === currentVersionId &&
                version.status === 'COMPLETED';

              return (
                <li
                  key={version.id}
                  className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                  data-testid={`version-row-${String(version.versionNumber)}`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">v{version.versionNumber}</span>
                      {isCurrent && (
                        <Badge
                          variant="default"
                          data-testid={`current-version-badge-${String(version.versionNumber)}`}
                        >
                          Current
                        </Badge>
                      )}
                      <StatusBadge status={version.status} />
                    </div>
                    <p className="truncate text-sm text-foreground">{version.originalFilename}</p>
                    <p className="text-xs text-muted-foreground">
                      Uploaded {formatTimestamp(version.createdAt)} ·{' '}
                      {formatFileSize(version.fileSizeBytes)}
                      {version.pageCount ? ` · ${String(version.pageCount)} pages` : ''}
                    </p>
                    {version.status === 'FAILED' && version.errorMessage && (
                      <p className="text-xs text-destructive" role="note">
                        Processing error: {version.errorMessage}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <a
                      href={`${getApiBaseUrl()}/api/versions/${encodeURIComponent(version.id)}/file`}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`open-version-file-${String(version.versionNumber)}`}
                      className={cn(buttonVariants({ variant: 'outline', size: 'xs' }), 'shrink-0')}
                    >
                      <ExternalLink className="size-3" aria-hidden="true" />
                      <span>Open file</span>
                    </a>

                    {onDeleteVersion ? (
                      confirmDeleteVersionId === version.id ? (
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="destructive"
                            size="xs"
                            disabled={deletingVersionId === version.id}
                            onClick={async () => {
                              setDeletingVersionId(version.id);
                              setDeleteVersionError(null);
                              try {
                                await onDeleteVersion(version.id);
                                setConfirmDeleteVersionId(null);
                              } catch (err) {
                                setDeleteVersionError(
                                  err instanceof Error ? err.message : 'Unable to delete version.',
                                );
                              } finally {
                                setDeletingVersionId(null);
                              }
                            }}
                            data-testid={`confirm-delete-version-${String(version.versionNumber)}`}
                          >
                            {deletingVersionId === version.id ? '...' : 'Confirm'}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={deletingVersionId === version.id}
                            onClick={() => setConfirmDeleteVersionId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={deletingVersionId === version.id}
                          onClick={() => {
                            setConfirmDeleteVersionId(version.id);
                            setDeleteVersionError(null);
                          }}
                          aria-label={`Delete v${String(version.versionNumber)}`}
                          data-testid={`delete-version-${String(version.versionNumber)}`}
                        >
                          <Trash2 className="size-3" aria-hidden="true" />
                          <span>Delete</span>
                        </Button>
                      )
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
