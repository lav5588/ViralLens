import {
  ensureDomEnvironment,
  TestRouterProvider,
  type RecordedNavigation,
} from '@/test/dom-setup';
import type {
  DocumentDetail,
  DocumentSummary,
  DocumentUploadResponse,
  DocumentVersion,
  ListDocumentsResponse,
} from '@virallens/shared';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@/lib/api-client';
import { DocumentLibrary } from './document-library';
import { consumePendingChatScope } from '@/lib/chat-scope';
import { VersionHistoryPanel } from './version-history-panel';

ensureDomEnvironment();

const DOC_ID = '11111111-1111-4111-8111-111111111111';
const VER_1_ID = '22222222-2222-4222-8222-222222222221';
const VER_2_ID = '22222222-2222-4222-8222-222222222222';
const JOB_ID = '33333333-3333-4333-8333-333333333333';

function makeVersion(overrides: Partial<DocumentVersion> = {}): DocumentVersion {
  return {
    id: VER_1_ID,
    documentId: DOC_ID,
    versionNumber: 1,
    originalFilename: 'architecture.pdf',
    mimeType: 'application/pdf',
    fileSizeBytes: 2048,
    checksum: 'abc123',
    pageCount: 12,
    status: 'COMPLETED',
    errorMessage: null,
    createdAt: '2026-12-12T10:00:00.000Z',
    processedAt: '2026-12-12T10:00:05.000Z',
    ...overrides,
  };
}

function makeDocument(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  const currentVersion = makeVersion();
  return {
    id: DOC_ID,
    title: 'Architecture Spec',
    currentVersionId: VER_1_ID,
    currentVersion,
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:00:05.000Z',
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe('DocumentLibrary component tests', () => {
  it('renders loading state and then empty state when user has no documents', async () => {
    let resolveList!: (value: ListDocumentsResponse) => void;
    const listDocumentsFn = () =>
      new Promise<ListDocumentsResponse>((resolve) => {
        resolveList = resolve;
      });

    render(
      <TestRouterProvider pathname="/documents">
        <DocumentLibrary listDocumentsFn={listDocumentsFn} />
      </TestRouterProvider>,
    );

    assert.ok(screen.getByTestId('library-loading'));

    resolveList({ items: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } });

    await waitFor(() => {
      assert.ok(screen.getByTestId('library-empty'));
    });
    assert.match(screen.getByTestId('library-empty').textContent ?? '', /no documents yet/i);
  });

  it('renders error state and retries loading when retry is clicked', async () => {
    const user = userEvent.setup();
    let callCount = 0;
    const listDocumentsFn = async (): Promise<ListDocumentsResponse> => {
      callCount += 1;
      if (callCount === 1) {
        throw new ApiClientError({
          status: 500,
          code: 'INTERNAL_ERROR',
          message: 'Something went wrong on our side. Please try again.',
        });
      }
      return {
        items: [makeDocument()],
        meta: {
          page: 1,
          limit: 50,
          total: 1,
          totalPages: 1,
        },
      };
    };

    render(
      <TestRouterProvider pathname="/documents">
        <DocumentLibrary listDocumentsFn={listDocumentsFn} />
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByTestId('library-error'));
    });

    await user.click(screen.getByRole('button', { name: /try again/i }));

    await waitFor(() => {
      assert.ok(screen.getByTestId(`document-card-${DOC_ID}`));
    });
    assert.equal(callCount, 2);
  });

  it('renders documents, no-results search state, and Start chat navigation', async () => {
    const user = userEvent.setup();
    const recorded: RecordedNavigation = { pushed: [], replaced: [] };

    render(
      <TestRouterProvider pathname="/documents" recorded={recorded}>
        <DocumentLibrary
          listDocumentsFn={async () => ({
            items: [makeDocument()],
            meta: {
              page: 1,
              limit: 50,
              total: 1,
              totalPages: 1,
            },
          })}
        />
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByTestId(`document-card-${DOC_ID}`));
    });
    assert.ok(screen.getByTestId(`doc-current-badge-${DOC_ID}`));
    assert.ok(screen.getByTestId('status-badge-COMPLETED'));

    // Search with no match
    const searchInput = screen.getByTestId('document-search-input');
    await user.type(searchInput, 'nonexistent-query');
    assert.ok(screen.getByTestId('library-no-results'));

    await user.click(screen.getByRole('button', { name: /clear search/i }));
    assert.ok(screen.getByTestId(`document-card-${DOC_ID}`));

    // Start chat navigates to /chat without exposing documentId in the URL
    await user.click(screen.getByTestId(`start-chat-${DOC_ID}`));
    assert.deepEqual(recorded.pushed, ['/chat']);
    assert.equal(consumePendingChatScope()?.documentId, DOC_ID);
  });

  it('validates upload form client-side and reports progress on valid upload', async () => {
    const user = userEvent.setup();
    let uploadedTitle = '';

    render(
      <TestRouterProvider pathname="/documents">
        <DocumentLibrary
          listDocumentsFn={async () => ({
            items: [],
            meta: {
              page: 1,
              limit: 50,
              total: 0,
              totalPages: 0,
            },
          })}
          uploadDocumentFn={async ({ file, title, onProgress }) => {
            uploadedTitle = title;
            onProgress?.(50);
            onProgress?.(100);
            const version = makeVersion({
              originalFilename: file.name,
              status: 'COMPLETED',
            });
            const response: DocumentUploadResponse = {
              document: makeDocument({ title, currentVersion: version }),
              version,
              job: {
                id: JOB_ID,
                documentVersionId: version.id,
                status: 'COMPLETED',
                attempts: 1,
                errorMessage: null,
                startedAt: '2026-12-12T10:00:01.000Z',
                completedAt: '2026-12-12T10:00:05.000Z',
                createdAt: '2026-12-12T10:00:00.000Z',
              },
            };
            return response;
          }}
        />
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByTestId('library-empty'));
    });

    await user.click(screen.getByTestId('open-upload-button'));
    assert.ok(screen.getByTestId('document-upload-form'));

    // Submit empty form -> validation feedback
    await user.click(screen.getByTestId('submit-upload-button'));
    assert.match(
      screen.getByTestId('document-upload-form').textContent ?? '',
      /select a document/i,
    );

    // Select a valid PDF file
    const fileInput = screen.getByLabelText(/document file/i);
    const pdfFile = new File(['%PDF-1.4\n'], 'roadmap-2026.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    // Title auto-populated from filename
    const titleInput = screen.getByLabelText(/document title/i) as HTMLInputElement;
    assert.equal(titleInput.value, 'roadmap-2026');

    await user.click(screen.getByTestId('submit-upload-button'));

    await waitFor(() => {
      assert.ok(screen.getByTestId(`document-card-${DOC_ID}`));
    });
    assert.equal(uploadedTitle, 'roadmap-2026');
  });

  it('deletes a document after inline confirmation and removes it from the library', async () => {
    const user = userEvent.setup();
    const doc = makeDocument({
      id: DOC_ID,
      title: 'Delete Me',
      currentVersionId: VER_1_ID,
    });
    let deletedId: string | null = null;

    render(
      <TestRouterProvider>
        <DocumentLibrary
          listDocumentsFn={async () => ({
            items: [doc],
            meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
          })}
          deleteDocumentFn={async (id) => {
            deletedId = id;
            return {
              documentId: id,
              deleted: true,
              storageObjectsPendingCleanup: false,
              status: 'COMPLETED',
              attempts: 1,
              lastError: null,
              completedAt: '2026-12-12T10:00:05.000Z',
            };
          }}
        />
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByTestId(`document-card-${DOC_ID}`));
    });

    await user.click(screen.getByTestId(`doc-actions-menu-${DOC_ID}`));
    await user.click(screen.getByTestId(`delete-document-${DOC_ID}`));
    assert.ok(screen.getByTestId(`confirm-delete-${DOC_ID}`));
    await user.click(screen.getByTestId(`confirm-delete-${DOC_ID}`));

    await waitFor(() => {
      assert.equal(screen.queryByTestId(`document-card-${DOC_ID}`), null);
    });
    assert.equal(deletedId, DOC_ID);
    assert.ok(screen.getByTestId('delete-document-notice'));
  });

  it('marks only the completed currentVersionId as Current and never marks a FAILED version current', () => {
    const v1 = makeVersion({
      id: VER_1_ID,
      versionNumber: 1,
      originalFilename: 'v1.pdf',
      status: 'COMPLETED',
    });
    const v2 = makeVersion({
      id: VER_2_ID,
      versionNumber: 2,
      originalFilename: 'v2-corrupt.pdf',
      status: 'FAILED',
      pageCount: null,
      errorMessage: 'Corrupt PDF header',
      processedAt: null,
    });

    const detail: DocumentDetail = {
      id: DOC_ID,
      title: 'Architecture Spec',
      currentVersionId: VER_1_ID,
      versions: [v2, v1],
      createdAt: '2026-12-12T10:00:00.000Z',
      updatedAt: '2026-12-12T10:05:00.000Z',
    };

    render(
      <VersionHistoryPanel
        documentTitle={detail.title}
        versions={detail.versions}
        currentVersionId={detail.currentVersionId}
        isLoading={false}
        error={null}
        onRetry={() => {}}
        onUploadNewVersion={() => {}}
      />,
    );

    // v1 is marked Current; v2 (FAILED) is NOT marked Current even though it has a higher version number
    assert.ok(screen.getByTestId('current-version-badge-1'));
    assert.equal(screen.queryByTestId('current-version-badge-2'), null);
    assert.ok(screen.getByTestId('status-badge-FAILED'));
    assert.match(screen.getByTestId('version-row-2').textContent ?? '', /corrupt pdf header/i);
  });

  it('refuses to mark a version as Current if currentVersionId erroneously points to a FAILED version', () => {
    const failedV1 = makeVersion({
      id: VER_1_ID,
      versionNumber: 1,
      status: 'FAILED',
      errorMessage: 'Extraction failed',
    });

    render(
      <VersionHistoryPanel
        documentTitle="Broken Doc"
        versions={[failedV1]}
        currentVersionId={VER_1_ID}
        isLoading={false}
        error={null}
        onRetry={() => {}}
        onUploadNewVersion={() => {}}
      />,
    );

    assert.equal(screen.queryByTestId('current-version-badge-1'), null);
  });
});
