import {
  apiErrorResponseSchema,
  deleteDocumentResponseSchema,
  deleteVersionResponseSchema,
  documentDetailSchema,
  documentSummarySchema,
  documentUploadResponseSchema,
  listDocumentVersionsResponseSchema,
  listDocumentsResponseSchema,
  versionStatusResponseSchema,
  type DeleteDocumentResponse,
  type DeleteVersionResponse,
  type DocumentDetail,
  type DocumentSummary,
  type DocumentUploadResponse,
  type ListDocumentVersionsResponse,
  type ListDocumentsResponse,
  type UpdateDocumentRequest,
  type VersionStatusResponse,
} from '@virallens/shared';
import {
  ApiClientError,
  getApiBaseUrl,
  getCsrfHeaders,
  getFriendlyErrorMessage,
  parseErrorResponse,
  parseJsonWithSchema,
  performRequest,
  type ApiClientOptions,
} from './api-client';

export interface PaginationParams {
  page?: number;
  limit?: number;
}

export interface UploadDocumentParams {
  file: File;
  title: string;
  onProgress?: (percent: number) => void;
}

export interface UploadDocumentVersionParams {
  documentId: string;
  file: File;
  onProgress?: (percent: number) => void;
}

function buildPaginationQuery(params?: PaginationParams): string {
  if (!params) {
    return '';
  }
  const search = new URLSearchParams();
  if (params.page !== undefined) {
    search.set('page', String(params.page));
  }
  if (params.limit !== undefined) {
    search.set('limit', String(params.limit));
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

function parseXhrError(status: number, responseText: string): ApiClientError {
  let rawJson: unknown = null;
  try {
    rawJson = responseText ? JSON.parse(responseText) : null;
  } catch {
    return new ApiClientError({
      status,
      code: 'INVALID_RESPONSE',
      message: getFriendlyErrorMessage(status, 'Upload failed. Please try again.'),
    });
  }

  const parsed = apiErrorResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    return new ApiClientError({
      status,
      code: 'INVALID_RESPONSE',
      message: getFriendlyErrorMessage(status, 'Upload failed. Please try again.'),
    });
  }

  return new ApiClientError({
    status,
    code: parsed.data.error.code,
    message: getFriendlyErrorMessage(status, parsed.data.error.message),
    details: parsed.data.error.details,
  });
}

function uploadWithXhr(
  path: string,
  formData: FormData,
  onProgress: ((percent: number) => void) | undefined,
  options: ApiClientOptions,
): Promise<DocumentUploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const url = `${getApiBaseUrl(options.baseUrl)}${path}`;
    xhr.open('POST', url, true);
    xhr.withCredentials = true;

    const csrfHeaders = getCsrfHeaders(options.cookieHeader);
    for (const [key, value] of Object.entries(csrfHeaders)) {
      xhr.setRequestHeader(key, value);
    }

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const percent = Math.min(
            100,
            Math.max(0, Math.round((event.loaded / event.total) * 100)),
          );
          onProgress(percent);
        }
      };
    }

    xhr.onerror = () => {
      reject(
        new ApiClientError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: 'Unable to reach the server. Check your connection and try again.',
        }),
      );
    };

    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(parseXhrError(xhr.status, xhr.responseText));
        return;
      }

      try {
        onProgress?.(100);
        const rawJson = xhr.responseText ? (JSON.parse(xhr.responseText) as unknown) : null;
        resolve(parseJsonWithSchema(documentUploadResponseSchema, rawJson, xhr.status));
      } catch (error) {
        if (error instanceof ApiClientError) {
          reject(error);
          return;
        }
        reject(
          new ApiClientError({
            status: xhr.status,
            code: 'INVALID_RESPONSE',
            message: 'Unexpected response from server.',
          }),
        );
      }
    };

    onProgress?.(0);
    xhr.send(formData);
  });
}

async function uploadMultipart(
  path: string,
  formData: FormData,
  onProgress: ((percent: number) => void) | undefined,
  options: ApiClientOptions = {},
): Promise<DocumentUploadResponse> {
  // Use XMLHttpRequest in browser environments when no custom fetchImpl is provided
  // so real upload progress events are emitted.
  if (typeof XMLHttpRequest !== 'undefined' && !options.fetchImpl) {
    return uploadWithXhr(path, formData, onProgress, options);
  }

  onProgress?.(10);
  const response = await performRequest(
    path,
    {
      method: 'POST',
      headers: getCsrfHeaders(options.cookieHeader),
      body: formData,
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  onProgress?.(100);
  return parseJsonWithSchema(documentUploadResponseSchema, await response.json(), response.status);
}

export async function listDocuments(
  params?: PaginationParams & { search?: string },
  options: ApiClientOptions = {},
): Promise<ListDocumentsResponse> {
  const baseQuery = buildPaginationQuery(params);
  const trimmedSearch = params?.search?.trim();
  const query = trimmedSearch
    ? `${baseQuery ? `${baseQuery}&` : '?'}search=${encodeURIComponent(trimmedSearch)}`
    : baseQuery;
  const response = await performRequest(`/api/documents${query}`, { method: 'GET' }, options);

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(listDocumentsResponseSchema, await response.json(), response.status);
}

export async function getDocumentDetail(
  documentId: string,
  options: ApiClientOptions = {},
): Promise<DocumentDetail> {
  const response = await performRequest(
    `/api/documents/${encodeURIComponent(documentId)}`,
    { method: 'GET' },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(documentDetailSchema, await response.json(), response.status);
}

export async function listDocumentVersions(
  documentId: string,
  params?: PaginationParams,
  options: ApiClientOptions = {},
): Promise<ListDocumentVersionsResponse> {
  const response = await performRequest(
    `/api/documents/${encodeURIComponent(documentId)}/versions${buildPaginationQuery(params)}`,
    { method: 'GET' },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(
    listDocumentVersionsResponseSchema,
    await response.json(),
    response.status,
  );
}

export async function getVersionStatus(
  versionId: string,
  options: ApiClientOptions = {},
): Promise<VersionStatusResponse> {
  const response = await performRequest(
    `/api/versions/${encodeURIComponent(versionId)}/status`,
    { method: 'GET' },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(versionStatusResponseSchema, await response.json(), response.status);
}

export async function uploadDocument(
  params: UploadDocumentParams,
  options: ApiClientOptions = {},
): Promise<DocumentUploadResponse> {
  const formData = new FormData();
  formData.append('title', params.title.trim());
  formData.append('file', params.file);

  return uploadMultipart('/api/documents', formData, params.onProgress, options);
}

export async function uploadDocumentVersion(
  params: UploadDocumentVersionParams,
  options: ApiClientOptions = {},
): Promise<DocumentUploadResponse> {
  const formData = new FormData();
  formData.append('file', params.file);

  return uploadMultipart(
    `/api/documents/${encodeURIComponent(params.documentId)}/versions`,
    formData,
    params.onProgress,
    options,
  );
}

export async function updateDocumentTitle(
  documentId: string,
  input: UpdateDocumentRequest,
  options: ApiClientOptions = {},
): Promise<DocumentSummary> {
  const response = await performRequest(
    `/api/documents/${encodeURIComponent(documentId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getCsrfHeaders(options.cookieHeader),
      },
      body: JSON.stringify({ title: input.title }),
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(documentSummarySchema, await response.json(), response.status);
}

export async function deleteDocument(
  documentId: string,
  options: ApiClientOptions = {},
): Promise<DeleteDocumentResponse> {
  const response = await performRequest(
    `/api/documents/${encodeURIComponent(documentId)}`,
    {
      method: 'DELETE',
      headers: {
        ...getCsrfHeaders(options.cookieHeader),
      },
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(deleteDocumentResponseSchema, await response.json(), response.status);
}

export async function deleteDocumentVersion(
  versionId: string,
  options: ApiClientOptions = {},
): Promise<DeleteVersionResponse> {
  const response = await performRequest(
    `/api/versions/${encodeURIComponent(versionId)}`,
    {
      method: 'DELETE',
      headers: {
        ...getCsrfHeaders(options.cookieHeader),
      },
    },
    options,
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return parseJsonWithSchema(deleteVersionResponseSchema, await response.json(), response.status);
}
