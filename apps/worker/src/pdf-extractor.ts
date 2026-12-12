import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { EmptyOrScannedPdfError, PdfParseError } from './errors.js';

export interface ExtractedHeadingBlock {
  type: 'heading';
  text: string;
  level: number;
  pageNumber: number;
}

export interface ExtractedParagraphBlock {
  type: 'paragraph';
  text: string;
  pageNumber: number;
}

export interface ExtractedTableBlock {
  type: 'table';
  tableId: string;
  pageNumber: number;
  rows: string[][];
  text: string;
}

export type ExtractedBlock = ExtractedHeadingBlock | ExtractedParagraphBlock | ExtractedTableBlock;

export interface ExtractedTable {
  tableId: string;
  pageNumber: number;
  rows: string[][];
}

export interface ExtractedPage {
  pageNumber: number;
  text: string;
  blocks: ExtractedBlock[];
  headings: string[];
  tables: ExtractedTable[];
}

export interface ExtractedPdfDocument {
  pageCount: number;
  pages: ExtractedPage[];
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL: boolean;
}

interface VisualLine {
  y: number;
  height: number;
  cells: string[];
  text: string;
}

const MIN_EXTRACTABLE_NON_WS_CHARS = 10;

export function normalizeExtractedText(text: string): string {
  return text
    .normalize('NFC')
    .split('\0')
    .join('')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function computeMedian(values: number[]): number {
  if (values.length === 0) {
    return 12;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function groupItemsIntoLines(items: PositionedTextItem[]): VisualLine[] {
  if (items.length === 0) {
    return [];
  }

  // Sort top-to-bottom (higher y first in PDF coordinate space).
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);

  const lineGroups: PositionedTextItem[][] = [];
  for (const item of sorted) {
    const lastGroup = lineGroups[lineGroups.length - 1];
    if (!lastGroup) {
      lineGroups.push([item]);
      continue;
    }
    const ref = lastGroup[0]!;
    const tol = Math.max(2, Math.min(ref.height, item.height) * 0.45);
    if (Math.abs(ref.y - item.y) <= tol) {
      lastGroup.push(item);
    } else {
      lineGroups.push([item]);
    }
  }

  const lines: VisualLine[] = [];
  for (const group of lineGroups) {
    group.sort((a, b) => a.x - b.x);
    const lineHeight = computeMedian(group.map((g) => g.height).filter((h) => h > 0));
    const avgCharWidth = Math.max(
      3,
      computeMedian(
        group
          .filter((g) => g.str.trim().length > 0 && g.width > 0)
          .map((g) => g.width / g.str.length),
      ),
    );
    const columnGapThreshold = Math.max(18, avgCharWidth * 3.5);
    const spaceGapThreshold = Math.max(1.5, avgCharWidth * 0.3);

    const cells: string[] = [];
    let currentCell = '';
    let prevEndX: number | null = null;

    for (const item of group) {
      const piece = item.str;
      if (piece.trim().length === 0) {
        continue;
      }
      if (prevEndX === null) {
        currentCell = piece;
      } else {
        const gap = item.x - prevEndX;
        if (gap >= columnGapThreshold && currentCell.trim().length > 0 && piece.trim().length > 0) {
          cells.push(normalizeExtractedText(currentCell));
          currentCell = piece;
        } else if (
          gap >= spaceGapThreshold &&
          !currentCell.endsWith(' ') &&
          !piece.startsWith(' ')
        ) {
          currentCell += ` ${piece}`;
        } else {
          currentCell += piece;
        }
      }
      prevEndX = item.x + Math.max(item.width, piece.length * avgCharWidth * 0.6);
    }

    if (currentCell.trim().length > 0) {
      cells.push(normalizeExtractedText(currentCell));
    }

    const nonEmptyCells = cells.filter((c) => c.length > 0);
    if (nonEmptyCells.length === 0) {
      continue;
    }

    lines.push({
      y: group[0]!.y,
      height: lineHeight,
      cells: nonEmptyCells,
      text: nonEmptyCells.join(' '),
    });
  }

  return lines;
}

function isLikelyHeading(
  line: VisualLine,
  medianHeight: number,
): { isHeading: boolean; level: number } {
  if (line.cells.length !== 1) {
    return { isHeading: false, level: 0 };
  }
  const text = line.text.trim();
  if (text.length === 0 || text.length > 140) {
    return { isHeading: false, level: 0 };
  }

  if (line.height >= medianHeight * 1.4) {
    return { isHeading: true, level: 1 };
  }
  if (line.height >= medianHeight * 1.18) {
    return { isHeading: true, level: 2 };
  }

  // Numbered section headings (e.g. "1. Introduction", "2.1 Revenue")
  if (
    /^(?:Section\s+\d+|Chapter\s+\d+|\d+(?:\.\d+)*\.?\s+[A-Z][A-Za-z0-9 ,:&/-]{2,80})$/.test(text)
  ) {
    return { isHeading: true, level: 2 };
  }

  return { isHeading: false, level: 0 };
}

function buildPageBlocks(
  lines: VisualLine[],
  pageNumber: number,
  medianHeight: number,
): { blocks: ExtractedBlock[]; headings: string[]; tables: ExtractedTable[] } {
  const blocks: ExtractedBlock[] = [];
  const headings: string[] = [];
  const tables: ExtractedTable[] = [];

  let i = 0;
  let tableCounter = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    // Detect multi-row tables (2+ consecutive lines with 2+ cells)
    if (line.cells.length >= 2) {
      const tableLines: VisualLine[] = [line];
      let j = i + 1;
      while (j < lines.length && lines[j]!.cells.length >= 2) {
        tableLines.push(lines[j]!);
        j += 1;
      }

      if (tableLines.length >= 2) {
        tableCounter += 1;
        const tableId = `table-p${String(pageNumber)}-${String(tableCounter)}`;
        const rows = tableLines.map((tl) => tl.cells);
        const text = rows.map((row) => row.join(' | ')).join('\n');
        blocks.push({
          type: 'table',
          tableId,
          pageNumber,
          rows,
          text,
        });
        tables.push({ tableId, pageNumber, rows });
        i = j;
        continue;
      }
    }

    const headingCheck = isLikelyHeading(line, medianHeight);
    if (headingCheck.isHeading) {
      blocks.push({
        type: 'heading',
        text: line.text,
        level: headingCheck.level,
        pageNumber,
      });
      headings.push(line.text);
      i += 1;
      continue;
    }

    // Group consecutive paragraph lines until a heading, table, or large vertical gap
    const paragraphLines: string[] = [line.text];
    let prevY = line.y;
    let k = i + 1;
    while (k < lines.length) {
      const next = lines[k]!;
      // Stop if next starts a table
      if (next.cells.length >= 2 && k + 1 < lines.length && lines[k + 1]!.cells.length >= 2) {
        break;
      }
      if (isLikelyHeading(next, medianHeight).isHeading) {
        break;
      }
      const verticalGap = prevY - next.y;
      if (verticalGap > medianHeight * 1.8) {
        break;
      }
      paragraphLines.push(next.text);
      prevY = next.y;
      k += 1;
    }

    blocks.push({
      type: 'paragraph',
      text: normalizeExtractedText(paragraphLines.join(' ')),
      pageNumber,
    });
    i = k;
  }

  return { blocks, headings, tables };
}

/**
 * Extracts normalized per-page text, headings, and best-effort tables from a PDF buffer.
 * Throws EmptyOrScannedPdfError when no extractable text is found.
 */
export async function extractPdfDocument(
  buffer: Buffer | Uint8Array,
): Promise<ExtractedPdfDocument> {
  const data = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  let pdfDocument: Awaited<ReturnType<typeof getDocument>['promise']>;
  try {
    const loadingTask = getDocument({
      data,
      useSystemFonts: true,
      useWorkerFetch: false,
      verbosity: 0,
    });
    pdfDocument = await loadingTask.promise;
  } catch (error) {
    throw new PdfParseError('Failed to parse PDF document', error);
  }

  try {
    const pageCount = pdfDocument.numPages;
    if (pageCount === 0) {
      throw new EmptyOrScannedPdfError('PDF has 0 pages');
    }

    const rawPages: Array<{ pageNumber: number; lines: VisualLine[]; heights: number[] }> = [];
    const allHeights: number[] = [];

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdfDocument.getPage(pageNumber);
      const textContent = await page.getTextContent();

      const items: PositionedTextItem[] = [];
      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || typeof rawItem.str !== 'string') {
          continue;
        }
        const transform = Array.isArray(rawItem.transform)
          ? rawItem.transform
          : [1, 0, 0, 12, 0, 0];
        const height =
          typeof rawItem.height === 'number' && rawItem.height > 0
            ? rawItem.height
            : Math.hypot(Number(transform[0] ?? 0), Number(transform[1] ?? 0)) || 12;
        items.push({
          str: rawItem.str,
          x: Number(transform[4] ?? 0),
          y: Number(transform[5] ?? 0),
          width: typeof rawItem.width === 'number' ? rawItem.width : 0,
          height,
          hasEOL: Boolean(rawItem.hasEOL),
        });
        if (rawItem.str.trim().length > 0 && height > 0) {
          allHeights.push(height);
        }
      }

      const lines = groupItemsIntoLines(items);
      rawPages.push({ pageNumber, lines, heights: allHeights });
    }

    const medianHeight = computeMedian(allHeights);
    const pages: ExtractedPage[] = rawPages.map(({ pageNumber, lines }) => {
      const { blocks, headings, tables } = buildPageBlocks(lines, pageNumber, medianHeight);
      const pageText = normalizeExtractedText(blocks.map((block) => block.text).join('\n\n'));
      return {
        pageNumber,
        text: pageText,
        blocks,
        headings,
        tables,
      };
    });

    const totalNonWhitespaceChars = pages.reduce(
      (sum, page) => sum + page.text.replace(/\s+/g, '').length,
      0,
    );

    if (totalNonWhitespaceChars < MIN_EXTRACTABLE_NON_WS_CHARS) {
      throw new EmptyOrScannedPdfError();
    }

    return { pageCount, pages };
  } catch (error) {
    if (error instanceof EmptyOrScannedPdfError || error instanceof PdfParseError) {
      throw error;
    }
    throw new PdfParseError('Failed to extract text from PDF document', error);
  } finally {
    await pdfDocument.cleanup();
  }
}
