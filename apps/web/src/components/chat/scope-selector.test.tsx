import { ensureDomEnvironment } from '@/test/dom-setup';
import type { DocumentSummary, DocumentVersion } from '@virallens/shared';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { normalizeScopeSelection, type ScopeState } from '@/lib/chat-scope';
import { ScopeSelector } from './scope-selector';

ensureDomEnvironment();

const DOC_1_ID = '11111111-1111-4111-8111-111111111111';
const DOC_2_ID = '11111111-1111-4111-8111-111111111112';
const VER_1_ID = '22222222-2222-4222-8222-222222222221';
const VER_2_ID = '22222222-2222-4222-8222-222222222222';
const VER_3_FAIL_ID = '22222222-2222-4222-8222-222222222223';
const DOC_2_VER_1_ID = '22222222-2222-4222-8222-222222222224';

const DOCS: DocumentSummary[] = [
  {
    id: DOC_1_ID,
    title: 'Quarterly Report',
    currentVersionId: VER_2_ID,
    currentVersion: null,
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:05:00.000Z',
  },
  {
    id: DOC_2_ID,
    title: 'Architecture Spec',
    currentVersionId: DOC_2_VER_1_ID,
    currentVersion: {
      id: DOC_2_VER_1_ID,
      documentId: DOC_2_ID,
      versionNumber: 1,
      originalFilename: 'arch.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 1024,
      checksum: 'hash-arch',
      pageCount: 3,
      status: 'COMPLETED',
      errorMessage: null,
      createdAt: '2026-12-12T10:00:00.000Z',
      processedAt: '2026-12-12T10:01:00.000Z',
    },
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:01:00.000Z',
  },
];

const VERSIONS: DocumentVersion[] = [
  {
    id: VER_1_ID,
    documentId: DOC_1_ID,
    versionNumber: 1,
    originalFilename: 'q3-v1.pdf',
    mimeType: 'application/pdf',
    fileSizeBytes: 1024,
    checksum: 'hash1',
    pageCount: 5,
    status: 'COMPLETED',
    errorMessage: null,
    createdAt: '2026-12-12T10:00:00.000Z',
    processedAt: '2026-12-12T10:01:00.000Z',
  },
  {
    id: VER_2_ID,
    documentId: DOC_1_ID,
    versionNumber: 2,
    originalFilename: 'q3-v2.pdf',
    mimeType: 'application/pdf',
    fileSizeBytes: 2048,
    checksum: 'hash2',
    pageCount: 6,
    status: 'COMPLETED',
    errorMessage: null,
    createdAt: '2026-12-12T10:02:00.000Z',
    processedAt: '2026-12-12T10:03:00.000Z',
  },
  {
    id: VER_3_FAIL_ID,
    documentId: DOC_1_ID,
    versionNumber: 3,
    originalFilename: 'q3-v3-broken.pdf',
    mimeType: 'application/pdf',
    fileSizeBytes: 512,
    checksum: 'hash3',
    pageCount: null,
    status: 'FAILED',
    errorMessage: 'Corrupt PDF',
    createdAt: '2026-12-12T10:04:00.000Z',
    processedAt: null,
  },
];

afterEach(() => {
  cleanup();
});

describe('ScopeSelector component tests', () => {
  it('prevents version selection when no document is selected', () => {
    const normalized = normalizeScopeSelection({ documentId: null, versionId: VER_1_ID });
    assert.deepEqual(normalized, {
      documentId: null,
      documentIds: [],
      documentTargets: [],
      versionId: null,
    });

    render(
      <ScopeSelector
        documents={DOCS}
        versions={VERSIONS}
        scope={{ documentId: null, versionId: null }}
        onChange={() => {}}
      />,
    );

    assert.ok(screen.getByTestId('chat-scope-add-trigger'));
    assert.ok(screen.getByTestId('scope-all-docs-badge'));
  });

  it('supports plus-button search, selecting multiple docs with specific versions, and removing chips', async () => {
    const user = userEvent.setup();

    function Harness() {
      const [scope, setScope] = React.useState<ScopeState>({
        documentId: null,
        documentIds: [],
        documentTargets: [],
        versionId: null,
      });

      return (
        <ScopeSelector
          documents={DOCS}
          versions={VERSIONS}
          scope={scope}
          onChange={setScope}
          listDocumentsFn={async (params) => {
            const q = (params?.search ?? '').toLowerCase();
            const items = q ? DOCS.filter((d) => d.title.toLowerCase().includes(q)) : DOCS;
            return {
              items,
              meta: { page: 1, limit: 10, total: items.length, totalPages: 1 },
            };
          }}
          listDocumentVersionsFn={async (id) => {
            const doc = DOCS.find((d) => d.id === id)!;
            const items = id === DOC_1_ID ? VERSIONS : [doc.currentVersion!];
            return {
              items,
              meta: { page: 1, limit: 100, total: items.length, totalPages: 1 },
            };
          }}
        />
      );
    }

    render(<Harness />);

    await user.click(screen.getByTestId('chat-scope-add-trigger'));
    assert.ok(screen.getByTestId('scope-doc-search'));

    // Click multi-version doc -> expands its completed versions (v1 and v2, excluding FAILED v3)
    await user.click(screen.getByTestId(`scope-doc-option-${DOC_1_ID}`));
    await waitFor(() => {
      assert.ok(screen.getByTestId(`scope-version-option-${VER_1_ID}`));
    });
    assert.equal(screen.queryByTestId(`scope-version-option-${VER_3_FAIL_ID}`), null);

    await user.click(screen.getByTestId(`scope-version-option-${VER_1_ID}`));
    assert.ok(screen.getByTestId(`scope-chip-${DOC_1_ID}`));
    assert.match(screen.getByTestId(`scope-chip-${DOC_1_ID}`).textContent ?? '', /v1/);

    // Select a second single-version doc directly
    await user.click(screen.getByTestId(`scope-doc-option-${DOC_2_ID}`));
    await waitFor(() => {
      assert.ok(screen.getByTestId(`scope-chip-${DOC_2_ID}`));
    });

    // Remove the first doc chip via cross icon
    await user.click(screen.getByTestId(`scope-remove-${DOC_1_ID}`));
    assert.equal(screen.queryByTestId(`scope-chip-${DOC_1_ID}`), null);
    assert.ok(screen.getByTestId(`scope-chip-${DOC_2_ID}`));
  });
});
