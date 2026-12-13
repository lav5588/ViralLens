import { MAX_DOCUMENT_FILE_SIZE_BYTES } from '@virallens/shared';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  deriveTitleFromFilename,
  formatFileSize,
  isTerminalVersionStatus,
  validatePdfUploadInput,
} from './document-validation';
import { computeNextPollDelay } from './use-version-polling';

describe('document-validation', () => {
  it('derives clean titles from supported document filenames', () => {
    assert.equal(deriveTitleFromFilename('Quarterly Report.pdf'), 'Quarterly Report');
    assert.equal(deriveTitleFromFilename('Meeting Notes.txt'), 'Meeting Notes');
    assert.equal(deriveTitleFromFilename('Proposal.docx'), 'Proposal');
    assert.equal(deriveTitleFromFilename('  .PDF '), 'Untitled document');
  });

  it('accepts PDF, TXT, DOC, DOCX and rejects missing, unsupported, empty, and oversized files', () => {
    const missing = validatePdfUploadInput({ file: null, title: 'Doc', requireTitle: true });
    assert.equal(missing.ok, false);
    if (!missing.ok) {
      assert.match(missing.errors.file ?? '', /select a document/i);
    }

    const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    assert.equal(
      validatePdfUploadInput({ file: txtFile, title: 'Notes', requireTitle: true }).ok,
      true,
    );

    const docFile = new File(['doc-bytes'], 'legacy.doc', { type: 'application/msword' });
    assert.equal(
      validatePdfUploadInput({ file: docFile, title: 'Legacy', requireTitle: true }).ok,
      true,
    );

    const docxFile = new File(['docx-bytes'], 'spec.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    assert.equal(
      validatePdfUploadInput({ file: docxFile, title: 'Spec', requireTitle: true }).ok,
      true,
    );

    const pngFile = new File(['png'], 'image.png', { type: 'image/png' });
    const wrongType = validatePdfUploadInput({ file: pngFile, title: 'Doc', requireTitle: true });
    assert.equal(wrongType.ok, false);
    if (!wrongType.ok) {
      assert.match(wrongType.errors.file ?? '', /only pdf, txt, doc, and docx/i);
    }

    const emptyPdf = new File([], 'empty.pdf', { type: 'application/pdf' });
    const emptyRes = validatePdfUploadInput({ file: emptyPdf, title: 'Doc', requireTitle: true });
    assert.equal(emptyRes.ok, false);
    if (!emptyRes.ok) {
      assert.match(emptyRes.errors.file ?? '', /empty/i);
    }

    const hugePdf = {
      name: 'huge.pdf',
      type: 'application/pdf',
      size: MAX_DOCUMENT_FILE_SIZE_BYTES + 1,
    } as File;
    const hugeRes = validatePdfUploadInput({ file: hugePdf, title: 'Doc', requireTitle: true });
    assert.equal(hugeRes.ok, false);
    if (!hugeRes.ok) {
      assert.match(hugeRes.errors.file ?? '', /50\.0 mb/i);
    }
  });

  it('validates title when required and skips title when uploading a new version', () => {
    const pdf = new File(['%PDF-1.4'], 'spec.pdf', { type: 'application/pdf' });

    const missingTitle = validatePdfUploadInput({ file: pdf, title: '   ', requireTitle: true });
    assert.equal(missingTitle.ok, false);
    if (!missingTitle.ok) {
      assert.match(missingTitle.errors.title ?? '', /empty/i);
    }

    const validNewVersion = validatePdfUploadInput({ file: pdf, requireTitle: false });
    assert.equal(validNewVersion.ok, true);
  });

  it('formats file sizes and detects terminal statuses', () => {
    assert.equal(formatFileSize(512), '512 B');
    assert.equal(formatFileSize(2048), '2.0 KB');
    assert.equal(formatFileSize(5 * 1024 * 1024), '5.0 MB');

    assert.equal(isTerminalVersionStatus('UPLOADED'), false);
    assert.equal(isTerminalVersionStatus('PROCESSING'), false);
    assert.equal(isTerminalVersionStatus('COMPLETED'), true);
    assert.equal(isTerminalVersionStatus('FAILED'), true);
  });

  it('computes bounded exponential backoff delays for polling', () => {
    assert.equal(
      computeNextPollDelay(0, { initialDelayMs: 1000, maxDelayMs: 5000, backoffFactor: 2 }),
      1000,
    );
    assert.equal(
      computeNextPollDelay(1, { initialDelayMs: 1000, maxDelayMs: 5000, backoffFactor: 2 }),
      2000,
    );
    assert.equal(
      computeNextPollDelay(2, { initialDelayMs: 1000, maxDelayMs: 5000, backoffFactor: 2 }),
      4000,
    );
    assert.equal(
      computeNextPollDelay(3, { initialDelayMs: 1000, maxDelayMs: 5000, backoffFactor: 2 }),
      5000,
    );
    assert.equal(
      computeNextPollDelay(10, { initialDelayMs: 1000, maxDelayMs: 5000, backoffFactor: 2 }),
      5000,
    );
  });
});
