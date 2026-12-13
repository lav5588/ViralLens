import {
  ALLOWED_DOCUMENT_EXTENSIONS,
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
    .replace(/\.(pdf|txt|docx?)$/i, '')
    .trim();
  const base = stripped || 'Untitled document';
  return base.slice(0, MAX_DOCUMENT_TITLE_LENGTH);
}

export function isAllowedDocumentFile(file: Pick<File, 'name' | 'type'>): boolean {
  const normalizedName = file.name.trim().toLowerCase();
  const hasAllowedExtension = ALLOWED_DOCUMENT_EXTENSIONS.some((ext) =>
    normalizedName.endsWith(ext),
  );
  const normalizedType = file.type.trim().toLowerCase();
  if (normalizedType) {
    if ((ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(normalizedType)) {
      return true;
    }
    if (normalizedType === 'application/octet-stream' && hasAllowedExtension) {
      return true;
    }
    return false;
  }
  return hasAllowedExtension;
}

export const isAllowedPdfFile = isAllowedDocumentFile;

export function validatePdfUploadInput(input: {
  file: File | null;
  title?: string;
  requireTitle: boolean;
}): PdfUploadValidationResult {
  const errors: PdfUploadValidationErrors = {};

  if (!input.file) {
    errors.file = 'Please select a document file to upload.';
  } else if (!isAllowedDocumentFile(input.file)) {
    errors.file = 'Only PDF, TXT, DOC, and DOCX files are supported.';
  } else if (input.file.size <= 0) {
    errors.file = 'The selected file is empty.';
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
