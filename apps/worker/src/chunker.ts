import type { ExtractedBlock, ExtractedPdfDocument, ExtractedTable } from './pdf-extractor.js';

export interface ChunkingOptions {
  maxTokens?: number;
  overlapTokens?: number;
}

export interface ChunkTableMetadata {
  tableId: string;
  pageNumber: number;
  rowCount: number;
  colCount: number;
  rows: string[][];
}

export interface DocumentChunkMetadata extends Record<string, unknown> {
  pages: number[];
  headings: string[];
  activeHeading?: string;
  tables: ChunkTableMetadata[];
  blockTypes: string[];
}

export interface DocumentChunkInput {
  chunkIndex: number;
  content: string;
  pageStart: number;
  pageEnd: number;
  tokenCount: number;
  metadata: DocumentChunkMetadata;
}

interface TextSegment {
  text: string;
  pageNumber: number;
  blockType: ExtractedBlock['type'];
  heading?: string;
  activeHeading?: string;
  table?: ExtractedTable;
}

export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

function splitLongText(text: string, maxTokens: number): string[] {
  const maxChars = Math.max(40, maxTokens * 4);
  if (text.length <= maxChars) {
    return [text];
  }

  const parts: string[] = [];
  const words = text.split(/\s+/);
  let current = '';

  for (const word of words) {
    if (word.length > maxChars) {
      if (current.length > 0) {
        parts.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxChars) {
        parts.push(word.slice(i, i + maxChars));
      }
      continue;
    }

    const candidate = current.length > 0 ? `${current} ${word}` : word;
    if (candidate.length > maxChars && current.length > 0) {
      parts.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }

  if (current.length > 0) {
    parts.push(current);
  }

  return parts;
}

function splitLargeTableRows(
  table: ExtractedTable,
  maxTokens: number,
): Array<{ text: string; rows: string[][] }> {
  const maxChars = Math.max(80, maxTokens * 4);
  const fullText = table.rows.map((r) => r.join(' | ')).join('\n');
  if (fullText.length <= maxChars || table.rows.length <= 1) {
    return [{ text: fullText, rows: table.rows }];
  }

  const headerRow = table.rows[0]!;
  const headerLine = headerRow.join(' | ');
  const slices: Array<{ text: string; rows: string[][] }> = [];
  let currentRows: string[][] = [headerRow];
  let currentLen = headerLine.length;

  for (let i = 1; i < table.rows.length; i += 1) {
    const row = table.rows[i]!;
    const rowLine = row.join(' | ');
    if (currentRows.length > 1 && currentLen + 1 + rowLine.length > maxChars) {
      slices.push({
        text: currentRows.map((r) => r.join(' | ')).join('\n'),
        rows: currentRows,
      });
      currentRows = [headerRow, row];
      currentLen = headerLine.length + 1 + rowLine.length;
    } else {
      currentRows.push(row);
      currentLen += 1 + rowLine.length;
    }
  }

  if (currentRows.length > 0) {
    slices.push({
      text: currentRows.map((r) => r.join(' | ')).join('\n'),
      rows: currentRows,
    });
  }

  return slices;
}

function toSegments(extracted: ExtractedPdfDocument, maxTokens: number): TextSegment[] {
  const segments: TextSegment[] = [];
  let activeHeading: string | undefined;

  for (const page of extracted.pages) {
    for (const block of page.blocks) {
      if (block.type === 'heading') {
        activeHeading = block.text;
        segments.push({
          text: block.text,
          pageNumber: block.pageNumber,
          blockType: 'heading',
          heading: block.text,
          activeHeading,
        });
        continue;
      }

      if (block.type === 'table') {
        const slices = splitLargeTableRows(block, maxTokens);
        for (const slice of slices) {
          segments.push({
            text: slice.text,
            pageNumber: block.pageNumber,
            blockType: 'table',
            activeHeading,
            table: {
              tableId: block.tableId,
              pageNumber: block.pageNumber,
              rows: slice.rows,
            },
          });
        }
        continue;
      }

      const parts = splitLongText(block.text, maxTokens);
      for (const part of parts) {
        segments.push({
          text: part,
          pageNumber: block.pageNumber,
          blockType: 'paragraph',
          activeHeading,
        });
      }
    }
  }

  return segments;
}

function buildChunkFromSegments(chunkIndex: number, segments: TextSegment[]): DocumentChunkInput {
  const content = segments
    .map((s) => s.text)
    .join('\n\n')
    .trim();
  const pageSet = new Set<number>();
  const headingSet = new Set<string>();
  const blockTypeSet = new Set<string>();
  const tableMap = new Map<string, ChunkTableMetadata>();

  for (const seg of segments) {
    pageSet.add(seg.pageNumber);
    blockTypeSet.add(seg.blockType);
    if (seg.heading) {
      headingSet.add(seg.heading);
    }
    if (seg.table) {
      const existing = tableMap.get(seg.table.tableId);
      if (existing) {
        existing.rows.push(...seg.table.rows);
        existing.rowCount = existing.rows.length;
        existing.colCount = Math.max(existing.colCount, ...seg.table.rows.map((r) => r.length));
      } else {
        tableMap.set(seg.table.tableId, {
          tableId: seg.table.tableId,
          pageNumber: seg.table.pageNumber,
          rowCount: seg.table.rows.length,
          colCount: Math.max(0, ...seg.table.rows.map((r) => r.length)),
          rows: [...seg.table.rows],
        });
      }
    }
  }

  const pages = [...pageSet].sort((a, b) => a - b);
  const pageStart = pages[0] ?? 1;
  const pageEnd = pages[pages.length - 1] ?? pageStart;
  const activeHeading = segments[segments.length - 1]?.activeHeading;

  const metadata: DocumentChunkMetadata = {
    pages,
    headings: [...headingSet],
    ...(activeHeading ? { activeHeading } : {}),
    tables: [...tableMap.values()],
    blockTypes: [...blockTypeSet],
  };

  return {
    chunkIndex,
    content,
    pageStart,
    pageEnd,
    tokenCount: estimateTokenCount(content),
    metadata,
  };
}

function selectOverlapSegments(segments: TextSegment[], overlapTokens: number): TextSegment[] {
  if (overlapTokens <= 0 || segments.length === 0) {
    return [];
  }

  const selected: TextSegment[] = [];
  let tokens = 0;

  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i]!;
    const segTokens = estimateTokenCount(seg.text);
    if (selected.length > 0 && tokens + segTokens > overlapTokens) {
      break;
    }
    if (selected.length === 0 && segTokens > overlapTokens * 1.5) {
      // Take tail words of a single large segment so overlap remains bounded
      const maxOverlapChars = overlapTokens * 4;
      const tail = seg.text.slice(-maxOverlapChars).trim();
      const firstSpace = tail.indexOf(' ');
      const cleanTail = firstSpace > 0 ? tail.slice(firstSpace + 1).trim() : tail;
      if (cleanTail.length > 0) {
        selected.unshift({
          ...seg,
          text: cleanTail,
        });
      }
      break;
    }
    selected.unshift(seg);
    tokens += segTokens;
  }

  return selected;
}

/**
 * Splits an extracted PDF document into overlapping chunks with page range and structural metadata.
 */
export function chunkDocument(
  extracted: ExtractedPdfDocument,
  options: ChunkingOptions = {},
): DocumentChunkInput[] {
  const maxTokens = options.maxTokens ?? 500;
  const overlapTokens = options.overlapTokens ?? 80;

  if (maxTokens <= 0) {
    throw new Error('maxTokens must be positive');
  }
  if (overlapTokens < 0 || overlapTokens >= maxTokens) {
    throw new Error('overlapTokens must be >= 0 and < maxTokens');
  }

  const segments = toSegments(extracted, maxTokens);
  if (segments.length === 0) {
    return [];
  }

  const chunks: DocumentChunkInput[] = [];
  let currentSegments: TextSegment[] = [];
  let currentTokens = 0;

  for (const segment of segments) {
    const segTokens = estimateTokenCount(segment.text);
    const separatorTokens = currentSegments.length > 0 ? 1 : 0;

    if (currentSegments.length > 0 && currentTokens + separatorTokens + segTokens > maxTokens) {
      chunks.push(buildChunkFromSegments(chunks.length, currentSegments));

      const overlap = selectOverlapSegments(currentSegments, overlapTokens);
      const overlapTokenSum = overlap.reduce((sum, s) => sum + estimateTokenCount(s.text), 0);

      if (overlapTokenSum + segTokens <= maxTokens) {
        currentSegments = [...overlap, segment];
        currentTokens = overlapTokenSum + segTokens;
      } else {
        currentSegments = [segment];
        currentTokens = segTokens;
      }
    } else {
      currentSegments.push(segment);
      currentTokens += separatorTokens + segTokens;
    }
  }

  if (currentSegments.length > 0) {
    chunks.push(buildChunkFromSegments(chunks.length, currentSegments));
  }

  return chunks;
}
