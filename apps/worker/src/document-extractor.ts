import WordExtractor from 'word-extractor';
import { WorkerProcessingError } from './errors.js';
import {
  extractPdfDocument,
  type ExtractedBlock,
  type ExtractedPdfDocument,
} from './pdf-extractor.js';

function buildSinglePageDocument(rawText: string, emptyMessage: string): ExtractedPdfDocument {
  const normalized = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();

  if (!normalized) {
    throw new WorkerProcessingError(emptyMessage, {
      code: 'EMPTY_DOCUMENT',
      retryable: false,
    });
  }

  const rawParagraphs = normalized
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const blocks: ExtractedBlock[] = [];
  const headings: string[] = [];

  for (const para of rawParagraphs) {
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(para);
    if (headingMatch && !para.includes('\n')) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!.trim();
      headings.push(text);
      blocks.push({
        type: 'heading',
        text,
        level,
        pageNumber: 1,
      });
    } else {
      blocks.push({
        type: 'paragraph',
        text: para,
        pageNumber: 1,
      });
    }
  }

  return {
    pageCount: 1,
    pages: [
      {
        pageNumber: 1,
        text: normalized,
        blocks,
        headings,
        tables: [],
      },
    ],
  };
}

export async function extractTextDocument(buffer: Buffer): Promise<ExtractedPdfDocument> {
  if (buffer.includes(0x00)) {
    throw new WorkerProcessingError('Text file contains invalid binary NUL bytes', {
      code: 'TEXT_PARSE_ERROR',
      retryable: false,
    });
  }
  const text = buffer.toString('utf8');
  return buildSinglePageDocument(text, 'Text document contains no extractable text');
}

export async function extractWordDocument(buffer: Buffer): Promise<ExtractedPdfDocument> {
  try {
    const extractor = new WordExtractor();
    const doc = await extractor.extract(buffer);
    const body = doc.getBody().trim();
    const headers = doc.getHeaders({ includeFooters: false }).trim();
    const footers = doc.getFooters().trim();
    const combined = [headers, body, footers].filter((part) => part.length > 0).join('\n\n');
    return buildSinglePageDocument(combined, 'Word document contains no extractable text');
  } catch (error) {
    if (error instanceof WorkerProcessingError) {
      throw error;
    }
    const detail = error instanceof Error ? error.message : 'Unable to parse Word document';
    throw new WorkerProcessingError(`Failed to parse Word document: ${detail}`, {
      code: 'WORD_PARSE_ERROR',
      retryable: false,
      cause: error,
    });
  }
}

export async function extractDocument(
  buffer: Buffer,
  metadata: { mimeType?: string; originalFilename?: string } = {},
): Promise<ExtractedPdfDocument> {
  const mime = (metadata.mimeType ?? '').trim().toLowerCase();
  const filename = (metadata.originalFilename ?? '').trim().toLowerCase();

  if (mime === 'text/plain' || filename.endsWith('.txt')) {
    return extractTextDocument(buffer);
  }

  if (
    mime === 'application/msword' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    filename.endsWith('.doc') ||
    filename.endsWith('.docx')
  ) {
    return extractWordDocument(buffer);
  }

  return extractPdfDocument(buffer);
}
