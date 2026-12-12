import { ensureDomEnvironment } from '@/test/dom-setup';
import type { Citation, VersionSourceResponse } from '@virallens/shared';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CitationCard } from './citation-card';
import { MarkdownContent } from './markdown-content';
import { SourceViewer } from './source-viewer';

ensureDomEnvironment();

const DOC_ID = '11111111-1111-4111-8111-111111111111';
const VER_ID = '22222222-2222-4222-8222-222222222221';
const CHUNK_1_ID = '33333333-3333-4333-8333-333333333331';
const CHUNK_2_ID = '33333333-3333-4333-8333-333333333332';
const CITATION_ID = '44444444-4444-4444-8444-444444444441';

const SAMPLE_CITATION: Citation = {
  id: CITATION_ID,
  chunkId: CHUNK_2_ID,
  documentId: DOC_ID,
  documentTitle: 'Security Policy',
  documentVersionId: VER_ID,
  versionNumber: 2,
  pageStart: 3,
  pageEnd: 4,
  sourceRank: 1,
  similarityScore: 0.91,
  excerpt: 'All encryption keys must be rotated every 90 days.',
};

const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

describe('MarkdownContent, CitationCard, and SourceViewer tests', () => {
  it('renders Markdown safely and neutralizes raw HTML and javascript links', () => {
    const { container } = render(
      <MarkdownContent
        content={[
          '# Policy Summary',
          '',
          'Use **TLS 1.3** and `AES-256`.',
          '',
          '<script>window.__xss = true;</script>',
          '<img src=x onerror="alert(1)" />',
          '[Click me](javascript:alert(1)) and [Docs](https://example.com/docs)',
        ].join('\n')}
      />,
    );

    assert.equal(container.querySelectorAll('script').length, 0);
    assert.equal(container.querySelectorAll('img').length, 0);
    assert.ok(screen.getByText('Policy Summary'));
    assert.ok(screen.getByText('TLS 1.3'));
    assert.ok(screen.getByText(/<script>window\.__xss = true;<\/script>/));

    const safeLink = screen.getByRole('link', { name: 'Docs' }) as HTMLAnchorElement;
    assert.equal(safeLink.getAttribute('href'), 'https://example.com/docs');
    assert.equal(screen.queryByRole('link', { name: 'Click me' }), null);
  });

  it('renders citation card metadata and opens SourceViewer highlighting the cited chunk', async () => {
    const user = userEvent.setup();
    const selectedIds: string[] = [];

    const { rerender } = render(
      <CitationCard
        citation={SAMPLE_CITATION}
        onSelect={(citation) => {
          selectedIds.push(citation.id);
        }}
      />,
    );

    assert.ok(screen.getByText('Security Policy'));
    assert.ok(screen.getByText('v2'));
    assert.ok(screen.getByText('pp. 3–4'));
    assert.ok(screen.getByText(SAMPLE_CITATION.excerpt));

    await user.click(screen.getByTestId(`citation-card-${CITATION_ID}`));
    assert.deepEqual(selectedIds, [CITATION_ID]);

    const sourcePayload: VersionSourceResponse = {
      versionId: VER_ID,
      documentId: DOC_ID,
      documentTitle: 'Security Policy',
      versionNumber: 2,
      originalFilename: 'security-policy-v2.pdf',
      pageCount: 5,
      chunks: [
        {
          id: CHUNK_1_ID,
          chunkIndex: 0,
          content: 'Introduction to company security controls.',
          pageStart: 1,
          pageEnd: 2,
        },
        {
          id: CHUNK_2_ID,
          chunkIndex: 1,
          content:
            'Key management policy: All encryption keys must be rotated every 90 days. Audit logs are retained.',
          pageStart: 3,
          pageEnd: 4,
        },
      ],
    };

    globalThis.fetch = (async () =>
      new Response(JSON.stringify(sourcePayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    rerender(<SourceViewer citation={SAMPLE_CITATION} onClose={() => {}} />);

    await waitFor(() => {
      assert.ok(screen.getByTestId('cited-source-chunk'));
    });

    const citedChunk = screen.getByTestId('cited-source-chunk');
    assert.equal(citedChunk.getAttribute('data-cited'), 'true');
    const mark = citedChunk.querySelector('mark');
    assert.ok(mark);
    assert.equal(mark?.textContent, 'All encryption keys must be rotated every 90 days.');
  });

  it('handles 404 cross-user citation lookup safely without exposing another user file', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: { code: 'NOT_FOUND', message: 'Document version not found' },
        }),
        { status: 404, headers: { 'content-type': 'application/json' } },
      )) as typeof fetch;

    render(<SourceViewer citation={SAMPLE_CITATION} onClose={() => {}} />);

    await waitFor(() => {
      assert.ok(screen.getByText('Unable to load source'));
    });

    assert.ok(
      screen.getByText(
        'Source document version was not found or is not accessible in your account.',
      ),
    );
  });
});
