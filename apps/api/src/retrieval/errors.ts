import type { ApiErrorCode } from '@virallens/shared';
import { getHttpStatusForErrorCode } from '@virallens/shared';

/**
 * Base error for retrieval validation and scope resolution failures.
 */
export class RetrievalError extends Error {
  readonly code: ApiErrorCode;
  readonly statusCode: number;

  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'RetrievalError';
    this.code = code;
    this.statusCode = getHttpStatusForErrorCode(code);
  }
}

/**
 * Thrown when the requested retrieval scope is structurally invalid (e.g. versionId without documentId)
 * or query parameters fail validation.
 */
export class InvalidRetrievalScopeError extends RetrievalError {
  constructor(message = 'Invalid retrieval scope') {
    super('INVALID_CHAT_SCOPE', message);
    this.name = 'InvalidRetrievalScopeError';
  }
}

/**
 * Thrown when query embedding or retrieval options fail validation.
 */
export class RetrievalValidationError extends RetrievalError {
  constructor(message = 'Invalid retrieval query parameters') {
    super('VALIDATION_ERROR', message);
    this.name = 'RetrievalValidationError';
  }
}

/**
 * Thrown when the selected document or document version does not exist for the authenticated user.
 */
export class RetrievalScopeNotFoundError extends RetrievalError {
  constructor(message = 'Selected document or version was not found') {
    super('NOT_FOUND', message);
    this.name = 'RetrievalScopeNotFoundError';
  }
}

/**
 * Thrown when the selected document or version has not completed processing yet.
 */
export class RetrievalVersionNotReadyError extends RetrievalError {
  constructor(message = 'Selected document version is not ready for retrieval') {
    super('VERSION_NOT_READY', message);
    this.name = 'RetrievalVersionNotReadyError';
  }
}
