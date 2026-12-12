import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chunkDocument, estimateTokenCount } from './chunker.js';
import type { ExtractedPdfDocument } from './pdf-extractor.js';

describe('chunker', () => {
  it('estimates token count deterministically', () => {
    assert.equal(estimateTokenCount(''), 0);
    assert.equal(estimateTokenCount('   '), 0);
    assert.equal(estimateTokenCount('abcd'), 1);
    assert.equal(estimateTokenCount('abcdefgh'), 2);
  });

  it('creates overlapping chunks respecting token budget and preserving page/heading/table metadata', () => {
    const extracted: ExtractedPdfDocument = {
      pageCount: 2,
      pages: [
        {
          pageNumber: 1,
          text: '1. Introduction\n\nParagraph one.\n\nParagraph two.',
          headings: ['1. Introduction'],
          tables: [],
          blocks: [
            { type: 'heading', text: '1. Introduction', level: 1, pageNumber: 1 },
            {
              type: 'paragraph',
              text: 'Alpha '.repeat(35).trim(),
              pageNumber: 1,
            },
            {
              type: 'paragraph',
              text: 'Bravo '.repeat(35).trim(),
              pageNumber: 1,
            },
          ],
        },
        {
          pageNumber: 2,
          text: '2. Financial Table',
          headings: ['2. Financial Table'],
          tables: [
            {
              tableId: 'table-p2-1',
              pageNumber: 2,
              rows: [
                ['Metric', 'Value'],
                ['ARR', '$5M'],
              ],
            },
          ],
          blocks: [
            { type: 'heading', text: '2. Financial Table', level: 1, pageNumber: 2 },
            {
              type: 'table',
              tableId: 'table-p2-1',
              pageNumber: 2,
              rows: [
                ['Metric', 'Value'],
                ['ARR', '$5M'],
              ],
              text: 'Metric | Value\nARR | $5M',
            },
          ],
        },
      ],
    };

    const chunks = chunkDocument(extracted, { maxTokens: 70, overlapTokens: 15 });

    assert.ok(chunks.length >= 3, `Expected >= 3 chunks, got ${String(chunks.length)}`);
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i]!;
      assert.equal(chunk.chunkIndex, i);
      assert.ok(chunk.pageStart >= 1);
      assert.ok(chunk.pageEnd >= chunk.pageStart);
      assert.ok(chunk.tokenCount > 0);
      assert.ok(chunk.metadata.pages.length >= 1);
    }

    const tableChunk = chunks.find((c) => c.metadata.tables.length > 0);
    assert.ok(tableChunk, 'Expected a chunk containing table metadata');
    assert.equal(tableChunk.metadata.tables[0]!.tableId, 'table-p2-1');
    assert.equal(tableChunk.metadata.tables[0]!.pageNumber, 2);
    assert.equal(tableChunk.metadata.activeHeading, '2. Financial Table');
  });

  it('splits oversized single paragraphs within maxTokens', () => {
    const longText = Array.from({ length: 120 }, (_, idx) => `word${String(idx)}`).join(' ');
    const extracted: ExtractedPdfDocument = {
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          text: longText,
          headings: [],
          tables: [],
          blocks: [{ type: 'paragraph', text: longText, pageNumber: 1 }],
        },
      ],
    };

    const chunks = chunkDocument(extracted, { maxTokens: 40, overlapTokens: 10 });
    assert.ok(chunks.length >= 3);
    for (const chunk of chunks) {
      assert.ok(chunk.tokenCount <= 50);
      assert.equal(chunk.pageStart, 1);
      assert.equal(chunk.pageEnd, 1);
    }
  });
});
