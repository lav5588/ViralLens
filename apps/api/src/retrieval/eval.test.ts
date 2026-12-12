import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveRetrievalConfig } from './config.js';
import type { RetrievedChunk } from './service.js';

interface EvalCorpusChunk {
  chunk: Omit<RetrievedChunk, 'similarityScore' | 'cosineDistance'>;
  vector: number[];
}

interface SupportedEvalCase {
  question: string;
  queryVector: number[];
  expectedChunkIds: string[];
}

interface UnsupportedEvalCase {
  question: string;
  queryVector: number[];
}

function normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  return vec.map((v) => v / norm);
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return Math.max(0, Math.min(1, dot));
}

function evaluateFixtureRetrieval(
  corpus: EvalCorpusChunk[],
  queryVector: number[],
  topK: number,
  minSimilarity: number,
): RetrievedChunk[] {
  return corpus
    .map((entry) => {
      const similarityScore = cosineSimilarity(queryVector, entry.vector);
      return {
        ...entry.chunk,
        cosineDistance: Math.max(0, 1 - similarityScore),
        similarityScore,
      };
    })
    .filter((item) => item.similarityScore >= minSimilarity)
    .sort((a, b) => b.similarityScore - a.similarityScore)
    .slice(0, topK);
}

const EVAL_CORPUS: EvalCorpusChunk[] = [
  {
    chunk: {
      chunkId: 'chunk-revenue-q3',
      documentId: 'doc-finance',
      documentTitle: 'Q3 Financial Report',
      documentVersionId: 'ver-finance-1',
      versionNumber: 1,
      chunkIndex: 0,
      content: 'Q3 recurring revenue grew 28% year-over-year to $14.2M with net retention of 118%.',
      pageStart: 2,
      pageEnd: 2,
      tokenCount: 20,
      metadata: { heading: 'Revenue Highlights' },
    },
    vector: normalize([0.92, 0.25, 0.05, 0.02, 0.01, 0.0]),
  },
  {
    chunk: {
      chunkId: 'chunk-churn-q3',
      documentId: 'doc-finance',
      documentTitle: 'Q3 Financial Report',
      documentVersionId: 'ver-finance-1',
      versionNumber: 1,
      chunkIndex: 1,
      content:
        'Gross logo churn improved to 1.4% monthly following enterprise onboarding automation.',
      pageStart: 3,
      pageEnd: 3,
      tokenCount: 20,
      metadata: { heading: 'Retention Metrics' },
    },
    vector: normalize([0.78, 0.55, 0.08, 0.02, 0.0, 0.0]),
  },
  {
    chunk: {
      chunkId: 'chunk-security-encryption',
      documentId: 'doc-security',
      documentTitle: 'Security Architecture',
      documentVersionId: 'ver-sec-2',
      versionNumber: 2,
      chunkIndex: 0,
      content:
        'All customer PDFs are stored in private S3 buckets with AES-256 encryption at rest.',
      pageStart: 4,
      pageEnd: 5,
      tokenCount: 20,
      metadata: { heading: 'Data Protection' },
    },
    vector: normalize([0.05, 0.02, 0.95, 0.22, 0.05, 0.0]),
  },
  {
    chunk: {
      chunkId: 'chunk-incident-sla',
      documentId: 'doc-security',
      documentTitle: 'Security Architecture',
      documentVersionId: 'ver-sec-2',
      versionNumber: 2,
      chunkIndex: 1,
      content:
        'Severity-1 security incidents trigger paging within 15 minutes and customer notice within 24 hours.',
      pageStart: 8,
      pageEnd: 8,
      tokenCount: 20,
      metadata: { heading: 'Incident Response' },
    },
    vector: normalize([0.02, 0.04, 0.72, 0.65, 0.05, 0.0]),
  },
  {
    chunk: {
      chunkId: 'chunk-onboarding',
      documentId: 'doc-handbook',
      documentTitle: 'Employee Handbook',
      documentVersionId: 'ver-hr-1',
      versionNumber: 1,
      chunkIndex: 0,
      content: 'New engineers complete security training and MFA setup during their first week.',
      pageStart: 1,
      pageEnd: 1,
      tokenCount: 20,
      metadata: { heading: 'Week One' },
    },
    vector: normalize([0.01, 0.05, 0.35, 0.25, 0.88, 0.0]),
  },
];

const SUPPORTED_CASES: SupportedEvalCase[] = [
  {
    question: 'What was Q3 recurring revenue and net retention?',
    queryVector: normalize([0.9, 0.3, 0.04, 0.02, 0.0, 0.0]),
    expectedChunkIds: ['chunk-revenue-q3'],
  },
  {
    question: 'How are uploaded PDFs encrypted at rest?',
    queryVector: normalize([0.04, 0.02, 0.94, 0.25, 0.04, 0.0]),
    expectedChunkIds: ['chunk-security-encryption'],
  },
  {
    question: 'What is the Severity-1 incident notification SLA?',
    queryVector: normalize([0.02, 0.03, 0.7, 0.68, 0.05, 0.0]),
    expectedChunkIds: ['chunk-incident-sla'],
  },
];

const UNSUPPORTED_CASES: UnsupportedEvalCase[] = [
  {
    question: 'What is the company cafeteria menu on Fridays?',
    queryVector: normalize([0.02, 0.01, 0.02, 0.01, 0.02, 0.99]),
  },
  {
    question: 'What is the 2035 Mars orbital launch schedule?',
    queryVector: normalize([0.05, 0.02, 0.01, 0.03, 0.01, 0.98]),
  },
];

describe('Retrieval evaluation fixtures and threshold tuning', () => {
  it('retrieves expected source passages and filters unsupported queries with configured defaults', () => {
    const config = resolveRetrievalConfig();

    for (const evalCase of SUPPORTED_CASES) {
      const results = evaluateFixtureRetrieval(
        EVAL_CORPUS,
        evalCase.queryVector,
        config.defaultTopK,
        config.defaultMinSimilarity,
      );
      assert.ok(results.length > 0, `Expected results for: ${evalCase.question}`);
      const retrievedIds = results.map((r) => r.chunkId);
      for (const expectedId of evalCase.expectedChunkIds) {
        assert.ok(
          retrievedIds.includes(expectedId),
          `Expected chunk ${expectedId} in top-${String(config.defaultTopK)} for: ${evalCase.question}`,
        );
      }
      assert.equal(
        results[0]?.chunkId,
        evalCase.expectedChunkIds[0],
        `Expected ${evalCase.expectedChunkIds[0]} to rank first`,
      );
    }

    for (const unsupported of UNSUPPORTED_CASES) {
      const results = evaluateFixtureRetrieval(
        EVAL_CORPUS,
        unsupported.queryVector,
        config.defaultTopK,
        config.defaultMinSimilarity,
      );
      assert.equal(
        results.length,
        0,
        `Expected 0 chunks above minSimilarity=${String(config.defaultMinSimilarity)} for unsupported question: ${unsupported.question}`,
      );
    }
  });
});
