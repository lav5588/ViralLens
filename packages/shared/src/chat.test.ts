import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  chatScopeSelectionSchema,
  createConversationRequestSchema,
  resolveChatScope,
  sendMessageRequestSchema,
  sendMessageResponseSchema,
  updateConversationSelectionRequestSchema,
} from './index.js';

const DOC_ID = '11111111-1111-4111-8111-111111111111';
const VER_ID = '22222222-2222-4222-8222-222222222222';
const CONV_ID = '33333333-3333-4333-8333-333333333333';
const MSG_USER_ID = '44444444-4444-4444-8444-444444444444';
const MSG_ASST_ID = '55555555-5555-4555-8555-555555555555';
const CITATION_ID = '66666666-6666-4666-8666-666666666666';
const CHUNK_ID = '77777777-7777-4777-8777-777777777777';

describe('chat scope and conversation schemas', () => {
  it('resolves all-latest scope when neither documentId nor versionId is set', () => {
    assert.deepEqual(resolveChatScope({}), { mode: 'ALL_LATEST' });
    assert.deepEqual(resolveChatScope({ documentId: null, versionId: null }), {
      mode: 'ALL_LATEST',
    });
  });

  it('resolves document-latest scope when only documentId is set', () => {
    assert.deepEqual(resolveChatScope({ documentId: DOC_ID }), {
      mode: 'DOCUMENT_LATEST',
      documentId: DOC_ID,
    });
    assert.deepEqual(resolveChatScope({ documentId: DOC_ID, versionId: null }), {
      mode: 'DOCUMENT_LATEST',
      documentId: DOC_ID,
    });
  });

  it('resolves exact document-version scope when both documentId and versionId are set', () => {
    assert.deepEqual(resolveChatScope({ documentId: DOC_ID, versionId: VER_ID }), {
      mode: 'DOCUMENT_VERSION',
      documentId: DOC_ID,
      versionId: VER_ID,
    });
  });

  it('rejects versionId without documentId across all scope-bearing schemas', () => {
    const scopeResult = chatScopeSelectionSchema.safeParse({ versionId: VER_ID });
    assert.equal(scopeResult.success, false);

    const scopeNullDocResult = chatScopeSelectionSchema.safeParse({
      documentId: null,
      versionId: VER_ID,
    });
    assert.equal(scopeNullDocResult.success, false);

    const createConvResult = createConversationRequestSchema.safeParse({
      title: 'Invalid scope chat',
      versionId: VER_ID,
    });
    assert.equal(createConvResult.success, false);

    const patchSelectionResult = updateConversationSelectionRequestSchema.safeParse({
      versionId: VER_ID,
    });
    assert.equal(patchSelectionResult.success, false);

    const sendMessageResult = sendMessageRequestSchema.safeParse({
      content: 'What does section 2 say?',
      versionId: VER_ID,
    });
    assert.equal(sendMessageResult.success, false);
  });

  it('rejects empty or whitespace-only message content', () => {
    assert.equal(sendMessageRequestSchema.safeParse({ content: '   ' }).success, false);
    assert.equal(sendMessageRequestSchema.safeParse({ content: '' }).success, false);

    const valid = sendMessageRequestSchema.safeParse({
      content: '  Summarize the key findings.  ',
      documentId: DOC_ID,
    });
    assert.equal(valid.success, true);
    if (valid.success) {
      assert.equal(valid.data.content, 'Summarize the key findings.');
    }
  });

  it('validates grounded chat response with citations', () => {
    const now = '2026-12-12T07:45:00.000Z';
    const response = sendMessageResponseSchema.safeParse({
      conversation: {
        id: CONV_ID,
        title: 'Report Q&A',
        selectedDocumentId: DOC_ID,
        selectedVersionId: VER_ID,
        createdAt: now,
        updatedAt: now,
      },
      userMessage: {
        id: MSG_USER_ID,
        conversationId: CONV_ID,
        role: 'USER',
        content: 'What was revenue?',
        citations: [],
        createdAt: now,
      },
      assistantMessage: {
        id: MSG_ASST_ID,
        conversationId: CONV_ID,
        role: 'ASSISTANT',
        content: 'Revenue was $10M in Q4 [1].',
        citations: [
          {
            id: CITATION_ID,
            chunkId: CHUNK_ID,
            documentId: DOC_ID,
            documentTitle: 'Q4 Report',
            documentVersionId: VER_ID,
            versionNumber: 1,
            pageStart: 4,
            pageEnd: 4,
            sourceRank: 1,
            similarityScore: 0.91,
            excerpt: 'Total Q4 revenue reached $10M.',
          },
        ],
        createdAt: now,
      },
      insufficientEvidence: false,
    });

    assert.equal(response.success, true);
  });
});
