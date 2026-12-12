import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MAX_DOCUMENT_FILE_SIZE_BYTES,
  MAX_DOCUMENT_TITLE_LENGTH,
  documentTitleSchema,
  type VersionStatus,
} from '@virallens/shared';

export interface PdfUploadValidationErrors {
  file?: string;
  title?: string;
}

export type PdfUploadValidationResult =
  | {
      ok: true;
      file: File;
      title: string;
    }
  | {
      ok: false;
      errors: PdfUploadValidationErrors;
    };

export function deriveTitleFromFilename(filename: string): string {
  const stripped = filename
    .trim()
    .replace(/\.pdf$/i, '')
    .trim();
  const base = stripped || 'Untitled document';
  return base.slice(0, MAX_DOCUMENT_TITLE_LENGTH);
}

export function isAllowedPdfFile(file: Pick<File, 'name' | 'type'>): boolean {
  const normalizedType = file.type.trim().toLowerCase();
  if (normalizedType) {
    return (ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(normalizedType);
  }
  return file.name.trim().toLowerCase().endsWith('.pdf');
}

export function validatePdfUploadInput(input: {
  file: File | null;
  title?: string;
  requireTitle: boolean;
}): PdfUploadValidationResult {
  const errors: PdfUploadValidationErrors = {};

  if (!input.file) {
    errors.file = 'Please select a PDF file to upload.';
  } else if (!isAllowedPdfFile(input.file)) {
    errors.file = 'Only PDF files (.pdf) are supported.';
  } else if (input.file.size <= 0) {
    errors.file = 'The selected PDF file is empty.';
  } else if (input.file.size > MAX_DOCUMENT_FILE_SIZE_BYTES) {
    errors.file = `File size must be ${formatFileSize(MAX_DOCUMENT_FILE_SIZE_BYTES)} or smaller.`;
  }

  let validatedTitle = '';
  if (input.requireTitle) {
    const parsedTitle = documentTitleSchema.safeParse(input.title ?? '');
    if (!parsedTitle.success) {
      errors.title = parsedTitle.error.issues[0]?.message ?? 'Document title is required.';
    } else {
      validatedTitle = parsedTitle.data;
    }
  }

  if (errors.file || errors.title || !input.file) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    file: input.file,
    title: validatedTitle,
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${String(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function isTerminalVersionStatus(status: VersionStatus): boolean {
  return status === 'COMPLETED' || status === 'FAILED';
}
