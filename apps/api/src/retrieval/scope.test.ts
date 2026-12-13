import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import {
  cosineDistanceToSimilarity,
  InvalidRetrievalScopeError,
  parseRetrievalScopeRequest,
  resolveAndValidateRetrievalScope,
  resolveRetrievalConfig,
  RetrievalScopeNotFoundError,
  RetrievalValidationError,
  RetrievalVersionNotReadyError,
  validateAndFormatQueryEmbedding,
  type RetrievalScopeLookup,
} from './index.js';

const USER_ID = crypto.randomUUID();
const DOC_ID = crypto.randomUUID();
const V1_ID = crypto.randomUUID();
const V2_ID = crypto.randomUUID();

function createMockLookup(overrides: Partial<RetrievalScopeLookup> = {}): RetrievalScopeLookup {
  return {
    async findDocumentForUser() {
      return null;
    },
    async findVersionForUser() {
      return null;
    },
    ...overrides,
  };
}

describe('retrieval config', () => {
  it('resolves defaults when no env or overrides are provided', () => {
    const config = resolveRetrievalConfig({}, {});
    assert.equal(config.defaultTopK, 8);
    assert.equal(config.maxTopK, 50);
    assert.equal(config.defaultMinSimilarity, 0.25);
    assert.equal(config.embeddingDimensions, 1536);
    assert.equal(config.defaultSearchMode, 'hnsw');
  });

  it('parses valid environment overrides and rejects invalid values', () => {
    const config = resolveRetrievalConfig(
      {},
      {
        RETRIEVAL_TOP_K: '5',
        RETRIEVAL_MAX_TOP_K: '20',
        RETRIEVAL_MIN_SIMILARITY: '0.4',
        EMBEDDING_DIMENSIONS: '384',
        RETRIEVAL_SEARCH_MODE: 'exact',
      },
    );
    assert.equal(config.defaultTopK, 5);
    assert.equal(config.maxTopK, 20);
    assert.equal(config.defaultMinSimilarity, 0.4);
    assert.equal(config.embeddingDimensions, 384);
    assert.equal(config.defaultSearchMode, 'exact');

    assert.throws(() => resolveRetrievalConfig({}, { RETRIEVAL_TOP_K: '0' }), /positive integer/i);
    assert.throws(
      () => resolveRetrievalConfig({}, { RETRIEVAL_TOP_K: '30', RETRIEVAL_MAX_TOP_K: '20' }),
      /cannot exceed/i,
    );
    assert.throws(
      () => resolveRetrievalConfig({}, { RETRIEVAL_MIN_SIMILARITY: '1.5' }),
      /between 0 and 1/i,
    );
    assert.throws(
      () => resolveRetrievalConfig({}, { RETRIEVAL_SEARCH_MODE: 'invalid' }),
      /hnsw.*exact/i,
    );
  });
});

describe('retrieval scope resolver', () => {
  it('resolves ALL_LATEST when neither documentId nor versionId is provided', async () => {
    let dbQueried = false;
    const lookup = createMockLookup({
      async findDocumentForUser() {
        dbQueried = true;
        return null;
      },
    });

    const scope = await resolveAndValidateRetrievalScope(lookup, {
      userId: USER_ID,
    });

    assert.deepEqual(scope, { mode: 'ALL_LATEST', userId: USER_ID });
    assert.equal(dbQueried, false);
  });

  it('rejects versionId without documentId before any database lookup', async () => {
    let dbQueried = false;
    const lookup = createMockLookup({
      async findDocumentForUser() {
        dbQueried = true;
        return null;
      },
      async findVersionForUser() {
        dbQueried = true;
        return null;
      },
    });

    await assert.rejects(
      () =>
        resolveAndValidateRetrievalScope(lookup, {
          userId: USER_ID,
          documentId: null,
          versionId: V1_ID,
        }),
      (err: unknown) =>
        err instanceof InvalidRetrievalScopeError && err.code === 'INVALID_CHAT_SCOPE',
    );
    assert.equal(dbQueried, false);
  });

  it('rejects malformed UUIDs before database lookup', () => {
    assert.throws(
      () =>
        parseRetrievalScopeRequest({
          userId: 'not-a-uuid',
        }),
      InvalidRetrievalScopeError,
    );
    assert.throws(
      () =>
        parseRetrievalScopeRequest({
          userId: USER_ID,
          documentId: 'bad-doc-id',
        }),
      InvalidRetrievalScopeError,
    );
    assert.throws(
      () =>
        parseRetrievalScopeRequest({
          userId: USER_ID,
          documentId: DOC_ID,
          versionId: 'bad-version-id',
        }),
      InvalidRetrievalScopeError,
    );
  });

  it('resolves DOCUMENT_LATEST to currentVersionId when document is owned and completed', async () => {
    const lookup = createMockLookup({
      async findDocumentForUser({ userId, documentId }) {
        assert.equal(userId, USER_ID);
        assert.equal(documentId, DOC_ID);
        return { id: DOC_ID, currentVersionId: V2_ID };
      },
      async findVersionForUser({ versionId }) {
        assert.equal(versionId, V2_ID);
        return { id: V2_ID, documentId: DOC_ID, status: 'COMPLETED' };
      },
    });

    const scope = await resolveAndValidateRetrievalScope(lookup, {
      userId: USER_ID,
      documentId: DOC_ID,
    });

    assert.deepEqual(scope, {
      mode: 'DOCUMENT_LATEST',
      userId: USER_ID,
      documentId: DOC_ID,
      versionId: V2_ID,
    });
  });

  it('throws RetrievalScopeNotFoundError when document does not exist or belongs to another user', async () => {
    const lookup = createMockLookup({
      async findDocumentForUser() {
        return null;
      },
    });

    await assert.rejects(
      () =>
        resolveAndValidateRetrievalScope(lookup, {
          userId: USER_ID,
          documentId: DOC_ID,
        }),
      (err: unknown) => err instanceof RetrievalScopeNotFoundError && err.code === 'NOT_FOUND',
    );
  });

  it('throws RetrievalVersionNotReadyError when DOCUMENT_LATEST has no completed currentVersionId', async () => {
    const lookup = createMockLookup({
      async findDocumentForUser() {
        return { id: DOC_ID, currentVersionId: null };
      },
    });

    await assert.rejects(
      () =>
        resolveAndValidateRetrievalScope(lookup, {
          userId: USER_ID,
          documentId: DOC_ID,
        }),
      (err: unknown) =>
        err instanceof RetrievalVersionNotReadyError && err.code === 'VERSION_NOT_READY',
    );
  });

  it('resolves DOCUMENT_VERSION when explicit version is owned and COMPLETED', async () => {
    const lookup = createMockLookup({
      async findVersionForUser({ userId, documentId, versionId }) {
        assert.equal(userId, USER_ID);
        assert.equal(documentId, DOC_ID);
        assert.equal(versionId, V1_ID);
        return { id: V1_ID, documentId: DOC_ID, status: 'COMPLETED' };
      },
    });

    const scope = await resolveAndValidateRetrievalScope(lookup, {
      userId: USER_ID,
      documentId: DOC_ID,
      versionId: V1_ID,
    });

    assert.deepEqual(scope, {
      mode: 'DOCUMENT_VERSION',
      userId: USER_ID,
      documentId: DOC_ID,
      versionId: V1_ID,
    });
  });

  it('rejects explicit DOCUMENT_VERSION that is PROCESSING or FAILED before vector search', async () => {
    for (const status of ['UPLOADED', 'PROCESSING', 'FAILED'] as const) {
      const lookup = createMockLookup({
        async findVersionForUser() {
          return { id: V2_ID, documentId: DOC_ID, status };
        },
      });

      await assert.rejects(
        () =>
          resolveAndValidateRetrievalScope(lookup, {
            userId: USER_ID,
            documentId: DOC_ID,
            versionId: V2_ID,
          }),
        (err: unknown) =>
          err instanceof RetrievalVersionNotReadyError && err.code === 'VERSION_NOT_READY',
      );
    }
  });

  it('resolves DOCUMENTS_VERSIONS for multiple documents with per-document versions', async () => {
    const DOC_2_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const lookup = createMockLookup({
      async findVersionForUser({ documentId, versionId }) {
        return { id: versionId, documentId, status: 'COMPLETED' };
      },
    });

    const scope = await resolveAndValidateRetrievalScope(lookup, {
      userId: USER_ID,
      documentTargets: [
        { documentId: DOC_ID, versionId: V1_ID },
        { documentId: DOC_2_ID, versionId: V2_ID },
      ],
    });

    assert.deepEqual(scope, {
      mode: 'DOCUMENTS_VERSIONS',
      userId: USER_ID,
      targets: [
        { documentId: DOC_ID, versionId: V1_ID },
        { documentId: DOC_2_ID, versionId: V2_ID },
      ],
    });
  });
});

describe('embedding validation and similarity convention', () => {
  it('validates embedding dimensions, finite values, and non-zero magnitude', () => {
    const literal = validateAndFormatQueryEmbedding([0.5, 0, -0.5], 3);
    assert.equal(literal, '[0.5,0,-0.5]');

    assert.throws(() => validateAndFormatQueryEmbedding([], 3), RetrievalValidationError);
    assert.throws(() => validateAndFormatQueryEmbedding([1, 2], 3), RetrievalValidationError);
    assert.throws(
      () => validateAndFormatQueryEmbedding([1, Number.NaN, 0], 3),
      RetrievalValidationError,
    );
    assert.throws(() => validateAndFormatQueryEmbedding([0, 0, 0], 3), RetrievalValidationError);
  });

  it('converts pgvector cosine distance to clamped [0, 1] similarity', () => {
    assert.equal(cosineDistanceToSimilarity(0), 1);
    assert.equal(cosineDistanceToSimilarity(0.25), 0.75);
    assert.equal(cosineDistanceToSimilarity(1), 0);
    assert.equal(cosineDistanceToSimilarity(1.5), 0);
    assert.equal(cosineDistanceToSimilarity(-0.0001), 1);
    assert.equal(cosineDistanceToSimilarity(Number.NaN), 0);
  });
});
