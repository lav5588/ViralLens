import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { EmptyOrScannedPdfError, PdfParseError } from './errors.js';
import { extractPdfDocument, normalizeExtractedText } from './pdf-extractor.js';

async function createMultiPagePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

  const page1 = doc.addPage([612, 792]);
  page1.drawText('1. Executive Summary', { x: 50, y: 740, size: 18, font: boldFont });
  page1.drawText('ViralLens processes multi-page PDF documents with strict version isolation.', {
    x: 50,
    y: 700,
    size: 12,
    font,
  });

  const page2 = doc.addPage([612, 792]);
  page2.drawText('2. Architecture Overview', { x: 50, y: 740, size: 18, font: boldFont });
  page2.drawText('Chunks are stored with page ranges and vector embeddings in PostgreSQL.', {
    x: 50,
    y: 700,
    size: 12,
    font,
  });

  return Buffer.from(await doc.save());
}

async function createTableHeavyPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

  const page = doc.addPage([612, 792]);
  page.drawText('Quarterly Metrics Report', { x: 50, y: 740, size: 18, font: boldFont });

  const rows = [
    ['Quarter', 'Revenue', 'Margin'],
    ['Q1 2026', '$1.2M', '42%'],
    ['Q2 2026', '$1.5M', '45%'],
    ['Q3 2026', '$1.9M', '48%'],
  ];

  let y = 680;
  for (const row of rows) {
    page.drawText(row[0]!, { x: 50, y, size: 11, font });
    page.drawText(row[1]!, { x: 220, y, size: 11, font });
    page.drawText(row[2]!, { x: 380, y, size: 11, font });
    y -= 24;
  }

  return Buffer.from(await doc.save());
}

async function createBlankPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  doc.addPage([612, 792]);
  return Buffer.from(await doc.save());
}

describe('pdf-extractor', () => {
  it('normalizes whitespace, line endings, and null bytes', () => {
    const raw = 'Hello\u0000   world\r\n\r\n\r\n  Line   two \t ';
    assert.equal(normalizeExtractedText(raw), 'Hello world\n\nLine two');
  });

  it('extracts multi-page text with page numbers and headings', async () => {
    const pdfBytes = await createMultiPagePdf();
    const extracted = await extractPdfDocument(pdfBytes);

    assert.equal(extracted.pageCount, 2);
    assert.equal(extracted.pages.length, 2);
    assert.equal(extracted.pages[0]!.pageNumber, 1);
    assert.equal(extracted.pages[1]!.pageNumber, 2);
    assert.ok(extracted.pages[0]!.text.includes('Executive Summary'));
    assert.ok(extracted.pages[1]!.text.includes('Architecture Overview'));
    assert.ok(extracted.pages[0]!.headings.some((h) => h.includes('Executive Summary')));
    assert.ok(extracted.pages[1]!.headings.some((h) => h.includes('Architecture Overview')));
  });

  it('extracts best-effort table metadata from table-heavy PDFs', async () => {
    const pdfBytes = await createTableHeavyPdf();
    const extracted = await extractPdfDocument(pdfBytes);

    assert.equal(extracted.pageCount, 1);
    const page = extracted.pages[0]!;
    assert.ok(page.tables.length >= 1, 'Expected at least one detected table');

    const table = page.tables[0]!;
    assert.equal(table.pageNumber, 1);
    assert.match(table.tableId, /^table-p1-\d+$/);
    assert.equal(table.rows.length, 4);
    assert.deepEqual(table.rows[0], ['Quarter', 'Revenue', 'Margin']);
    assert.deepEqual(table.rows[3], ['Q3 2026', '$1.9M', '48%']);
  });

  it('fails with EmptyOrScannedPdfError for blank or scanned PDFs', async () => {
    const blankPdf = await createBlankPdf();
    await assert.rejects(
      () => extractPdfDocument(blankPdf),
      (err: unknown) => err instanceof EmptyOrScannedPdfError && !err.retryable,
    );
  });

  it('fails with PdfParseError for corrupt PDF bytes', async () => {
    await assert.rejects(
      () => extractPdfDocument(Buffer.from('not-a-valid-pdf')),
      (err: unknown) => err instanceof PdfParseError && !err.retryable,
    );
  });
});
