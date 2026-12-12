import { ensureDomEnvironment } from '@/test/dom-setup';
import type { DocumentSummary, DocumentVersion } from '@virallens/shared';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { normalizeScopeSelection } from '@/lib/chat-scope';
import { ScopeSelector } from './scope-selector';

ensureDomEnvironment();

const DOC_1_ID = '11111111-1111-4111-8111-111111111111';
const VER_1_ID = '22222222-2222-4222-8222-222222222221';
const VER_2_ID = '22222222-2222-4222-8222-222222222222';
const VER_3_FAIL_ID = '22222222-2222-4222-8222-222222222223';

const DOCS: DocumentSummary[] = [
  {
    id: DOC_1_ID,
    title: 'Quarterly Report',
    currentVersionId: VER_2_ID,
    currentVersion: null,
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:05:00.000Z',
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
    assert.deepEqual(normalized, { documentId: null, versionId: null });

    render(
      <ScopeSelector
        documents={DOCS}
        versions={VERSIONS}
        scope={{ documentId: null, versionId: null }}
        onChange={() => {}}
      />,
    );

    const docSelect = screen.getByLabelText('Document scope') as HTMLSelectElement;
    const versionSelect = screen.getByLabelText('Version scope') as HTMLSelectElement;

    assert.equal(docSelect.value, '');
    assert.equal(versionSelect.disabled, true);
    assert.ok(screen.getByText('Version selection requires a specific document.'));
  });

  it('allows selecting a document and only completed versions, and resets version when switching to all docs', async () => {
    const user = userEvent.setup();
    const changes: Array<{ documentId: string | null; versionId: string | null }> = [];

    const { rerender } = render(
      <ScopeSelector
        documents={DOCS}
        versions={[]}
        scope={{ documentId: null, versionId: null }}
        onChange={(next) => changes.push(next)}
      />,
    );

    const docSelect = screen.getByLabelText('Document scope');
    await user.selectOptions(docSelect, DOC_1_ID);
    assert.deepEqual(changes[0], { documentId: DOC_1_ID, versionId: null });

    rerender(
      <ScopeSelector
        documents={DOCS}
        versions={VERSIONS}
        scope={{ documentId: DOC_1_ID, versionId: null }}
        onChange={(next) => changes.push(next)}
      />,
    );

    const versionSelect = screen.getByLabelText('Version scope') as HTMLSelectElement;
    assert.equal(versionSelect.disabled, false);

    // Only COMPLETED versions (v1, v2) should be selectable; FAILED v3 must not be listed
    const optionTexts = Array.from(versionSelect.options).map((opt) => opt.textContent ?? '');
    assert.ok(optionTexts.some((t) => t.includes('v1')));
    assert.ok(optionTexts.some((t) => t.includes('v2 (Latest)')));
    assert.equal(
      optionTexts.some((t) => t.includes('v3')),
      false,
    );

    await user.selectOptions(versionSelect, VER_1_ID);
    assert.deepEqual(changes[1], { documentId: DOC_1_ID, versionId: VER_1_ID });

    await user.selectOptions(docSelect, '');
    assert.deepEqual(changes[2], { documentId: null, versionId: null });
  });
});
