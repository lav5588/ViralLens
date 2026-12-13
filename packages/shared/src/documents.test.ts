import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_PAGE_LIMIT,
  DEFAULT_PAGE_NUMBER,
  JOB_STATUSES,
  MAX_DOCUMENT_FILE_SIZE_BYTES,
  MAX_PAGE_LIMIT,
  VERSION_STATUSES,
  documentIdParamSchema,
  documentUploadMetadataSchema,
  documentVersionParamsSchema,
  jobStatusSchema,
  paginationQuerySchema,
  versionIdParamSchema,
  versionStatusResponseSchema,
  versionStatusSchema,
} from './index.js';

const DOC_ID = '11111111-1111-4111-8111-111111111111';
const VER_ID = '22222222-2222-4222-8222-222222222222';
const JOB_ID = '33333333-3333-4333-8333-333333333333';

describe('document, version, and pagination schemas', () => {
  it('validates document and version UUID params', () => {
    assert.equal(documentIdParamSchema.safeParse({ documentId: DOC_ID }).success, true);
    assert.equal(versionIdParamSchema.safeParse({ versionId: VER_ID }).success, true);
    assert.equal(
      documentVersionParamsSchema.safeParse({ documentId: DOC_ID, versionId: VER_ID }).success,
      true,
    );

    assert.equal(documentIdParamSchema.safeParse({ documentId: 'not-a-uuid' }).success, false);
    assert.equal(versionIdParamSchema.safeParse({ versionId: '12345' }).success, false);
  });

  it('applies defaults and coerces valid pagination query values', () => {
    const defaults = paginationQuerySchema.parse({});
    assert.equal(defaults.page, DEFAULT_PAGE_NUMBER);
    assert.equal(defaults.limit, DEFAULT_PAGE_LIMIT);

    const coerced = paginationQuerySchema.parse({ page: '3', limit: '50' });
    assert.equal(coerced.page, 3);
    assert.equal(coerced.limit, 50);
  });

  it('rejects out-of-range or non-integer pagination query values', () => {
    assert.equal(paginationQuerySchema.safeParse({ page: 0 }).success, false);
    assert.equal(paginationQuerySchema.safeParse({ page: 1.5 }).success, false);
    assert.equal(paginationQuerySchema.safeParse({ limit: 0 }).success, false);
    assert.equal(paginationQuerySchema.safeParse({ limit: MAX_PAGE_LIMIT + 1 }).success, false);
    assert.equal(paginationQuerySchema.safeParse({ limit: 'abc' }).success, false);
  });

  it('enforces exact version and job status enums', () => {
    assert.deepEqual(VERSION_STATUSES, ['UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED']);
    assert.deepEqual(JOB_STATUSES, ['PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED']);

    for (const status of VERSION_STATUSES) {
      assert.equal(versionStatusSchema.safeParse(status).success, true);
    }
    for (const status of JOB_STATUSES) {
      assert.equal(jobStatusSchema.safeParse(status).success, true);
    }

    assert.equal(versionStatusSchema.safeParse('PENDING').success, false);
    assert.equal(jobStatusSchema.safeParse('UPLOADED').success, false);
  });

  it('validates upload metadata and rejects unsupported or oversized files', () => {
    const valid = documentUploadMetadataSchema.safeParse({
      title: 'Quarterly Report',
      originalFilename: 'q4-report.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 1024 * 1024,
      checksum: 'sha256:abcdef',
    });
    assert.equal(valid.success, true);

    const validTxt = documentUploadMetadataSchema.safeParse({
      originalFilename: 'notes.txt',
      mimeType: 'text/plain',
      fileSizeBytes: 500,
    });
    assert.equal(validTxt.success, true);

    const validDoc = documentUploadMetadataSchema.safeParse({
      originalFilename: 'legacy.doc',
      mimeType: 'application/msword',
      fileSizeBytes: 1500,
    });
    assert.equal(validDoc.success, true);

    const validDocx = documentUploadMetadataSchema.safeParse({
      originalFilename: 'spec.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileSizeBytes: 2500,
    });
    assert.equal(validDocx.success, true);

    const badMime = documentUploadMetadataSchema.safeParse({
      originalFilename: 'diagram.png',
      mimeType: 'image/png',
      fileSizeBytes: 500,
    });
    assert.equal(badMime.success, false);

    const tooLarge = documentUploadMetadataSchema.safeParse({
      originalFilename: 'huge.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: MAX_DOCUMENT_FILE_SIZE_BYTES + 1,
    });
    assert.equal(tooLarge.success, false);
  });

  it('validates version status response with processing job', () => {
    const now = '2026-12-12T07:45:00.000Z';
    const parsed = versionStatusResponseSchema.safeParse({
      versionId: VER_ID,
      documentId: DOC_ID,
      versionNumber: 2,
      status: 'PROCESSING',
      pageCount: null,
      errorMessage: null,
      processedAt: null,
      job: {
        id: JOB_ID,
        documentVersionId: VER_ID,
        status: 'RUNNING',
        attempts: 1,
        errorMessage: null,
        startedAt: now,
        completedAt: null,
        createdAt: now,
      },
    });
    assert.equal(parsed.success, true);
  });
});
