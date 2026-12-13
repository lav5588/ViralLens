'use client';

import type { Citation, SourceChunk, VersionSourceResponse } from '@virallens/shared';
import { ExternalLink, FileText, X } from 'lucide-react';
import * as React from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError, getApiBaseUrl } from '@/lib/api-client';
import { getVersionSource } from '@/lib/chat-client';
import { formatPageRange } from '@/lib/chat-scope';
import { cn } from 'cn';

interface SourceViewerProps {
  citation: Citation;
  onClose: () => void;
}

/**
 * Highlights the cited excerpt inside chunk content using safe React text nodes.
 */
function renderHighlightedText(content: string, excerpt: string): React.ReactNode {
  const cleanExcerpt = excerpt.replace(/\.{3}$/, '').trim();
  if (!cleanExcerpt || cleanExcerpt.length < 8) {
    return content;
  }

  const normalizedContent = content;
  const lowerContent = normalizedContent.toLowerCase();
  const lowerExcerpt = cleanExcerpt.toLowerCase();

  let matchIndex = lowerContent.indexOf(lowerExcerpt);
  let matchLength = cleanExcerpt.length;

  if (matchIndex === -1 && cleanExcerpt.length > 32) {
    const prefix = cleanExcerpt.slice(0, 32).toLowerCase();
    matchIndex = lowerContent.indexOf(prefix);
    matchLength = 32;
  }

  if (matchIndex === -1) {
    return content;
  }

  const before = normalizedContent.slice(0, matchIndex);
  const highlighted = normalizedContent.slice(matchIndex, matchIndex + matchLength);
  const after = normalizedContent.slice(matchIndex + matchLength);

  return (
    <>
      {before}
      <mark className="rounded bg-yellow-200/80 px-0.5 text-foreground dark:bg-yellow-500/30">
        {highlighted}
      </mark>
      {after}
    </>
  );
}

function getChunkPageLabel(chunk: SourceChunk): string {
  return formatPageRange(chunk.pageStart, chunk.pageEnd);
}

export function SourceViewer({ citation, onClose }: SourceViewerProps) {
  const [source, setSource] = React.useState<VersionSourceResponse | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const citedChunkRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    let cancelled = false;

    getVersionSource(citation.documentVersionId)
      .then((result) => {
        if (!cancelled) {
          setSource(result);
          setErrorMessage(null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setSource(null);
          if (error instanceof ApiClientError && error.status === 404) {
            setErrorMessage(
              'Source document version was not found or is not accessible in your account.',
            );
          } else if (error instanceof Error) {
            setErrorMessage(error.message);
          } else {
            setErrorMessage('Failed to load source document.');
          }
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [citation.documentVersionId]);

  React.useEffect(() => {
    if (!isLoading && source && citedChunkRef.current && scrollContainerRef.current) {
      const container = scrollContainerRef.current;
      const target = citedChunkRef.current;
      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const offsetTop = targetRect.top - containerRect.top + container.scrollTop;
      const centeredTop = Math.max(
        0,
        offsetTop - container.clientHeight / 2 + target.clientHeight / 2,
      );
      container.scrollTo?.({ top: centeredTop, behavior: 'smooth' });
    }
  }, [isLoading, source, citation.chunkId]);

  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const pdfUrl = `${getApiBaseUrl()}/api/versions/${encodeURIComponent(citation.documentVersionId)}/file`;

  return (
    <aside
      aria-label="Citation source viewer"
      data-testid="source-viewer"
      className="fixed inset-y-0 right-0 z-50 flex min-h-0 w-full max-w-md flex-col overflow-hidden rounded-l-xl border-l bg-card text-card-foreground shadow-xl lg:static lg:z-auto lg:h-full lg:w-auto lg:max-w-none lg:rounded-xl lg:border lg:shadow-sm"
    >
      <div className="flex items-start justify-between gap-3 border-b p-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2">
            <FileText className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="truncate text-sm font-semibold">
              {source?.documentTitle ?? citation.documentTitle}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Badge variant="outline" className="text-[11px]">
              v{source?.versionNumber ?? citation.versionNumber}
            </Badge>
            <Badge variant="secondary" className="text-[11px]">
              {formatPageRange(citation.pageStart, citation.pageEnd)}
            </Badge>
            {source?.originalFilename ? (
              <span className="truncate">{source.originalFilename}</span>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <a
            href={pdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: 'outline', size: 'xs' }))}
          >
            <ExternalLink className="size-3" aria-hidden="true" />
            <span>Open file</span>
          </a>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label="Close source viewer"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div ref={scrollContainerRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {isLoading ? (
          <div className="space-y-3" role="status" aria-live="polite">
            <span className="sr-only">
              Loading source text for {citation.documentTitle} (v{citation.versionNumber})...
            </span>
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="space-y-2 rounded-lg border p-3">
                <Skeleton className="h-3 w-28" />
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-11/12" />
                <Skeleton className="h-3.5 w-3/4" />
              </div>
            ))}
          </div>
        ) : null}

        {errorMessage ? (
          <Alert variant="destructive">
            <AlertTitle>Unable to load source</AlertTitle>
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ) : null}

        {!isLoading && !errorMessage && source ? (
          source.chunks.length === 0 ? (
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-xs">
              <p className="font-medium text-foreground">Cited excerpt</p>
              <p className="leading-relaxed text-muted-foreground">{citation.excerpt}</p>
            </div>
          ) : (
            source.chunks.map((chunk) => {
              const isCited = chunk.id === citation.chunkId;
              return (
                <div
                  key={chunk.id}
                  ref={isCited ? citedChunkRef : undefined}
                  data-testid={isCited ? 'cited-source-chunk' : `source-chunk-${chunk.id}`}
                  data-cited={isCited ? 'true' : 'false'}
                  className={cn(
                    'space-y-1.5 rounded-lg border p-3 text-xs transition-colors',
                    isCited
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                      : 'border-border bg-background',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-muted-foreground">
                      {getChunkPageLabel(chunk)} · Section {chunk.chunkIndex + 1}
                    </span>
                    {isCited ? (
                      <Badge variant="default" className="text-[10px]">
                        Cited source [{citation.sourceRank}]
                      </Badge>
                    ) : null}
                  </div>
                  <p className="whitespace-pre-wrap leading-relaxed text-foreground">
                    {isCited
                      ? renderHighlightedText(chunk.content, citation.excerpt)
                      : chunk.content}
                  </p>
                </div>
              );
            })
          )
        ) : null}
      </div>
    </aside>
  );
}
