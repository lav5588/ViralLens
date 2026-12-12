'use client';

import type { DocumentVersion } from '@virallens/shared';
import { AlertCircle, History, Loader2, RefreshCw, Upload, X } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatFileSize, formatTimestamp } from '@/lib/document-validation';
import { StatusBadge } from './status-badge';

export interface VersionHistoryPanelProps {
  documentTitle: string;
  versions: DocumentVersion[];
  currentVersionId: string | null;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onUploadNewVersion: () => void;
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
  onClose,
}: VersionHistoryPanelProps) {
  const sortedVersions = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);

  return (
    <Card data-testid="version-history-panel">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="size-4 text-primary" aria-hidden="true" />
            <span>Version history: {documentTitle}</span>
          </CardTitle>
          <CardDescription>
            The latest successfully processed version is marked as current. Historical versions can
            be selected from the chat scope selector.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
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
      </CardHeader>

      <CardContent>
        {isLoading ? (
          <div
            className="flex items-center gap-2 py-6 text-sm text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            <span>Loading version history...</span>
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
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
