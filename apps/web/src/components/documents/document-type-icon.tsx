import { cn } from 'cn';

export type DocumentKind = 'pdf' | 'txt' | 'doc' | 'docx' | 'unknown';

export function resolveDocumentKind(
  mimeType?: string | null,
  filename?: string | null,
): DocumentKind {
  const mime = (mimeType ?? '').trim().toLowerCase();
  const name = (filename ?? '').trim().toLowerCase();

  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    return 'pdf';
  }
  if (mime === 'text/plain' || name.endsWith('.txt')) {
    return 'txt';
  }
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    name.endsWith('.docx')
  ) {
    return 'docx';
  }
  if (mime === 'application/msword' || name.endsWith('.doc')) {
    return 'doc';
  }
  return 'unknown';
}

const KIND_STYLES: Record<
  DocumentKind,
  { label: string; badgeClass: string; strokeClass: string }
> = {
  pdf: {
    label: 'PDF',
    badgeClass: 'bg-red-500/15 text-red-600 border-red-500/25 dark:text-red-400',
    strokeClass: 'text-red-600 dark:text-red-400',
  },
  txt: {
    label: 'TXT',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 border-emerald-500/25 dark:text-emerald-400',
    strokeClass: 'text-emerald-600 dark:text-emerald-400',
  },
  doc: {
    label: 'DOC',
    badgeClass: 'bg-blue-500/15 text-blue-600 border-blue-500/25 dark:text-blue-400',
    strokeClass: 'text-blue-600 dark:text-blue-400',
  },
  docx: {
    label: 'DOCX',
    badgeClass: 'bg-indigo-500/15 text-indigo-600 border-indigo-500/25 dark:text-indigo-400',
    strokeClass: 'text-indigo-600 dark:text-indigo-400',
  },
  unknown: {
    label: 'FILE',
    badgeClass: 'bg-muted text-muted-foreground border-border',
    strokeClass: 'text-muted-foreground',
  },
};

export interface DocumentTypeIconProps {
  mimeType?: string | null;
  filename?: string | null;
  className?: string;
}

export function DocumentTypeIcon({ mimeType, filename, className }: DocumentTypeIconProps) {
  const kind = resolveDocumentKind(mimeType, filename);
  const style = KIND_STYLES[kind];

  return (
    <span
      data-testid={`doc-type-icon-${kind}`}
      title={`${style.label} document`}
      aria-label={`${style.label} document`}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-wide select-none',
        style.badgeClass,
        className,
      )}
    >
      <svg
        viewBox="0 0 16 16"
        fill="none"
        className={cn('size-3 shrink-0', style.strokeClass)}
        aria-hidden="true"
      >
        <path
          d="M4 1.75H9.5L12.75 5V13.25C12.75 13.8023 12.3023 14.25 11.75 14.25H4C3.44772 14.25 3 13.8023 3 13.25V2.75C3 2.19772 3.44772 1.75 4 1.75Z"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M9.25 1.75V5.25H12.75"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      </svg>
      <span>{style.label}</span>
    </span>
  );
}
