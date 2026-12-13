'use client';

import type { Citation } from '@virallens/shared';
import { BookOpen, FileText } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { formatPageRange } from '@/lib/chat-scope';
import { cn } from 'cn';

interface CitationCardProps {
  citation: Citation;
  isSelected?: boolean;
  onSelect: (citation: Citation) => void;
}

export function CitationCard({ citation, isSelected = false, onSelect }: CitationCardProps) {
  const pageLabel = formatPageRange(citation.pageStart, citation.pageEnd);

  return (
    <button
      type="button"
      onClick={() => onSelect(citation)}
      data-testid={`citation-card-${citation.id}`}
      aria-pressed={isSelected}
      className={cn(
        'group flex w-full min-w-0 max-w-full flex-col gap-1.5 overflow-hidden rounded-lg border bg-card p-2.5 text-left transition-colors outline-none sm:p-3',
        'hover:border-primary/60 hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
        isSelected && 'border-primary bg-primary/5',
      )}
    >
      <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Badge variant="secondary" className="shrink-0 font-mono text-[10px] sm:text-[11px]">
            [{citation.sourceRank}]
          </Badge>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] font-medium text-foreground sm:text-xs">
            <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{citation.documentTitle}</span>
          </span>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="text-[10px] sm:text-[11px]">
            v{citation.versionNumber}
          </Badge>
          <Badge variant="outline" className="text-[10px] sm:text-[11px]">
            {pageLabel}
          </Badge>
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-primary sm:text-[11px]">
            <BookOpen className="size-3" aria-hidden="true" />
            <span>View source</span>
          </span>
        </div>
      </div>

      <p className="line-clamp-2 w-full break-words text-[11px] leading-relaxed text-muted-foreground sm:text-xs">
        {citation.excerpt}
      </p>
    </button>
  );
}
