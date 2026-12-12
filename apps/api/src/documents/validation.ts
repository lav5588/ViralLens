import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  documentTitleSchema,
  documentUploadMetadataSchema,
  MAX_DOCUMENT_FILENAME_LENGTH,
  MAX_DOCUMENT_TITLE_LENGTH,
  type ApiErrorCode,
  type ApiErrorDetail,
} from '@virallens/shared';

const PDF_HEADER_REGEX = /^%PDF-\d\.\d/;
const HEADER_INSPECTION_BYTES = 32;

export interface UploadedFileInput {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface ValidatedPdfUpload {
  title: string;
  originalFilename: string;
  mimeType: 'application/pdf';
  fileSizeBytes: number;
  checksum: string;
  buffer: Buffer;
}

export type UploadValidationResult =
  | { ok: true; data: ValidatedPdfUpload }
  | {
      ok: false;
      status: number;
      code: ApiErrorCode;
      message: string;
      details?: ApiErrorDetail[];
    };

/**
 * Checks whether a buffer begins with a valid PDF header signature (%PDF-x.y),
 * allowing an optional UTF-8 BOM or leading ASCII whitespace within the first 16 bytes.
 */
export function hasValidPdfSignature(buffer: Buffer): boolean {
  if (buffer.length < 8) {
    return false;
  }

  let offset = 0;
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    offset = 3;
  }

  const headerSlice = buffer
    .subarray(offset, Math.min(buffer.length, offset + HEADER_INSPECTION_BYTES))
    .toString('latin1')
    .replace(/^[\r\n\t ]+/, '');

  return PDF_HEADER_REGEX.test(headerSlice);
}

/**
 * Normalizes a client-supplied filename to a safe basename within length limits.
 */
export function normalizeOriginalFilename(rawFilename: string): string {
  const base = path.basename(rawFilename).replace(/\0/g, '').trim();
  if (base.length <= MAX_DOCUMENT_FILENAME_LENGTH) {
    return base;
  }
  const ext = path.extname(base);
  const maxStemLength = Math.max(1, MAX_DOCUMENT_FILENAME_LENGTH - ext.length);
  return `${base.slice(0, maxStemLength)}${ext}`;
}

/**
 * Derives a document title from an explicit title field or falls back to the PDF filename stem.
 */
export function resolveDocumentTitle(
  rawTitle: unknown,
  originalFilename: string,
): { ok: true; title: string } | { ok: false; details: ApiErrorDetail[] } {
  if (typeof rawTitle === 'string' && rawTitle.trim().length > 0) {
    const parsed = documentTitleSchema.safeParse(rawTitle);
    if (!parsed.success) {
      return {
        ok: false,
        details: parsed.error.issues.map((issue) => ({
          field: 'title',
          code: issue.code,
          message: issue.message,
        })),
      };
    }
    return { ok: true, title: parsed.data };
  }

  if (rawTitle !== undefined && typeof rawTitle !== 'string') {
    return {
      ok: false,
      details: [
        {
          field: 'title',
          code: 'invalid_type',
          message: 'Document title must be a string',
        },
      ],
    };
  }

  const stem = originalFilename.replace(/\.pdf$/i, '').trim();
  const fallback = (stem || 'Untitled Document').slice(0, MAX_DOCUMENT_TITLE_LENGTH);
  return { ok: true, title: fallback };
}

/**
 * Validates an uploaded PDF file against configured size limits, extension, MIME type,
 * actual PDF binary signature, and shared metadata contracts, then computes its SHA-256 checksum.
 */
export function validatePdfUpload(
  file: UploadedFileInput | undefined,
  options: {
    maxUploadSizeBytes: number;
    rawTitle?: unknown;
    requireTitle?: boolean;
  },
): UploadValidationResult {
  if (!file) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'A PDF file is required in the "file" field',
      details: [{ field: 'file', code: 'required', message: 'PDF file is required' }],
    };
  }

  if (file.size <= 0 || file.buffer.length <= 0) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Uploaded PDF file cannot be empty',
      details: [{ field: 'file', code: 'too_small', message: 'Uploaded file cannot be empty' }],
    };
  }

  if (file.size > options.maxUploadSizeBytes || file.buffer.length > options.maxUploadSizeBytes) {
    return {
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: `Uploaded file exceeds maximum allowed size of ${String(options.maxUploadSizeBytes)} bytes`,
      details: [
        {
          field: 'file',
          code: 'too_big',
          message: `File size must be at most ${String(options.maxUploadSizeBytes)} bytes`,
        },
      ],
    };
  }

  const originalFilename = normalizeOriginalFilename(file.originalname || '');
  if (!originalFilename || !originalFilename.toLowerCase().endsWith('.pdf')) {
    return {
      ok: false,
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Only PDF files with a .pdf extension are supported',
      details: [
        {
          field: 'file',
          code: 'unsupported_extension',
          message: 'Filename must have a .pdf extension',
        },
      ],
    };
  }

  const normalizedMime = file.mimetype.trim().toLowerCase();
  if (normalizedMime !== 'application/pdf') {
    return {
      ok: false,
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Only application/pdf uploads are supported',
      details: [
        {
          field: 'file',
          code: 'unsupported_mime_type',
          message: 'MIME type must be application/pdf',
        },
      ],
    };
  }

  if (!hasValidPdfSignature(file.buffer)) {
    return {
      ok: false,
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Uploaded file content is not a valid PDF',
      details: [
        {
          field: 'file',
          code: 'invalid_pdf_signature',
          message: 'File content does not match a valid PDF header',
        },
      ],
    };
  }

  const titleResult = resolveDocumentTitle(options.rawTitle, originalFilename);
  if (!titleResult.ok) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Invalid document title',
      details: titleResult.details,
    };
  }

  const checksum = createHash('sha256').update(file.buffer).digest('hex');

  const metadataCheck = documentUploadMetadataSchema.safeParse({
    title: options.requireTitle !== false ? titleResult.title : undefined,
    originalFilename,
    mimeType: 'application/pdf',
    fileSizeBytes: file.buffer.length,
    checksum,
  });

  if (!metadataCheck.success) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Invalid document upload metadata',
      details: metadataCheck.error.issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : undefined,
        code: issue.code,
        message: issue.message,
      })),
    };
  }

  return {
    ok: true,
    data: {
      title: titleResult.title,
      originalFilename,
      mimeType: 'application/pdf',
      fileSizeBytes: file.buffer.length,
      checksum,
      buffer: file.buffer,
    },
  };
}
