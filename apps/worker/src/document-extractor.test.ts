import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractDocument, extractTextDocument } from './document-extractor.js';
import { WorkerProcessingError } from './errors.js';

describe('document-extractor', () => {
  it('extracts headings and paragraphs from UTF-8 .txt buffers', async () => {
    const buffer = Buffer.from(
      '\uFEFF# Architecture Notes\r\n\r\nFirst paragraph with details.\r\n\r\nSecond paragraph.',
      'utf8',
    );
    const extracted = await extractDocument(buffer, {
      mimeType: 'text/plain',
      originalFilename: 'notes.txt',
    });

    assert.equal(extracted.pageCount, 1);
    assert.equal(extracted.pages.length, 1);
    assert.deepEqual(extracted.pages[0]?.headings, ['Architecture Notes']);
    assert.equal(extracted.pages[0]?.blocks.length, 3);
    assert.equal(extracted.pages[0]?.blocks[0]?.type, 'heading');
    assert.equal(extracted.pages[0]?.blocks[1]?.type, 'paragraph');
  });

  it('rejects empty or binary-nul .txt files with non-retryable WorkerProcessingError', async () => {
    await assert.rejects(
      () => extractTextDocument(Buffer.from('   \r\n  ', 'utf8')),
      (error: unknown) =>
        error instanceof WorkerProcessingError &&
        error.code === 'EMPTY_DOCUMENT' &&
        error.retryable === false,
    );

    await assert.rejects(
      () => extractTextDocument(Buffer.from([0x41, 0x00, 0x42])),
      (error: unknown) =>
        error instanceof WorkerProcessingError &&
        error.code === 'TEXT_PARSE_ERROR' &&
        error.retryable === false,
    );
  });

  it('wraps invalid .docx buffers in a non-retryable WORD_PARSE_ERROR', async () => {
    await assert.rejects(
      () =>
        extractDocument(Buffer.from('not-a-valid-docx', 'utf8'), {
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          originalFilename: 'broken.docx',
        }),
      (error: unknown) =>
        error instanceof WorkerProcessingError &&
        error.code === 'WORD_PARSE_ERROR' &&
        error.retryable === false,
    );
  });
});
