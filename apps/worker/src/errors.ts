export class WorkerProcessingError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(message: string, options: { code: string; retryable: boolean; cause?: unknown }) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = this.constructor.name;
    this.code = options.code;
    this.retryable = options.retryable;
  }
}

export class EmptyOrScannedPdfError extends WorkerProcessingError {
  constructor(
    message = 'PDF contains no extractable text (empty or scanned PDF; OCR is not supported)',
  ) {
    super(message, { code: 'EMPTY_OR_SCANNED_PDF', retryable: false });
  }
}

export class PdfParseError extends WorkerProcessingError {
  constructor(message: string, cause?: unknown) {
    super(message, { code: 'PDF_PARSE_ERROR', retryable: false, cause });
  }
}

export class EmbeddingProviderError extends WorkerProcessingError {
  readonly statusCode?: number;
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    options: {
      retryable: boolean;
      statusCode?: number;
      retryAfterMs?: number;
      cause?: unknown;
    },
  ) {
    super(message, {
      code: 'EMBEDDING_PROVIDER_ERROR',
      retryable: options.retryable,
      cause: options.cause,
    });
    this.statusCode = options.statusCode;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export class StorageDownloadError extends WorkerProcessingError {
  constructor(message: string, options: { retryable: boolean; cause?: unknown }) {
    super(message, {
      code: 'STORAGE_DOWNLOAD_ERROR',
      retryable: options.retryable,
      cause: options.cause,
    });
  }
}
