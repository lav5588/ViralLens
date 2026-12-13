import { SearchParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { ensureDomEnvironment, TestRouterProvider } from '@/test/dom-setup';
import type {
  ConversationMessagesResponse,
  ConversationSummary,
  DocumentSummary,
  DocumentVersion,
  ListConversationsResponse,
  ListDocumentsResponse,
  ListDocumentVersionsResponse,
  SendMessageResponse,
  VersionSourceResponse,
} from '@virallens/shared';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatWorkspace } from './chat-workspace';

ensureDomEnvironment();

const DOC_1_ID = '11111111-1111-4111-8111-111111111111';
const VER_1_ID = '22222222-2222-4222-8222-222222222221';
const VER_2_ID = '22222222-2222-4222-8222-222222222222';
const CONV_1_ID = '55555555-5555-4555-8555-555555555551';
const USER_MSG_ID = '66666666-6666-4666-8666-666666666661';
const ASST_MSG_ID = '66666666-6666-4666-8666-666666666662';
const CHUNK_1_ID = '77777777-7777-4777-8777-777777777771';

const VERSIONS: DocumentVersion[] = [
  {
    id: VER_1_ID,
    documentId: DOC_1_ID,
    versionNumber: 1,
    originalFilename: 'handbook-v1.pdf',
    mimeType: 'application/pdf',
    fileSizeBytes: 1024,
    checksum: 'h1',
    pageCount: 4,
    status: 'COMPLETED',
    errorMessage: null,
    createdAt: '2026-12-12T10:00:00.000Z',
    processedAt: '2026-12-12T10:01:00.000Z',
  },
  {
    id: VER_2_ID,
    documentId: DOC_1_ID,
    versionNumber: 2,
    originalFilename: 'handbook-v2.pdf',
    mimeType: 'application/pdf',
    fileSizeBytes: 2048,
    checksum: 'h2',
    pageCount: 5,
    status: 'COMPLETED',
    errorMessage: null,
    createdAt: '2026-12-12T10:02:00.000Z',
    processedAt: '2026-12-12T10:03:00.000Z',
  },
];

const DOCS: DocumentSummary[] = [
  {
    id: DOC_1_ID,
    title: 'Employee Handbook',
    currentVersionId: VER_2_ID,
    currentVersion: VERSIONS[1] ?? null,
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:03:00.000Z',
  },
];

const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  window.sessionStorage.clear();
});

describe('ChatWorkspace E2E and accessibility tests', () => {
  it('supports all-documents chat, scope changes (doc-latest & historical v1), citation viewer, and refresh restoration', async () => {
    const user = userEvent.setup();
    const recordedRequests: Array<{ url: string; method: string; body?: unknown }> = [];

    let conversations: ConversationSummary[] = [];
    let messages: SendMessageResponse['assistantMessage'][] = [];
    let messageSeq = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const parsedBody = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
      recordedRequests.push({ url, method, body: parsedBody });

      if (url.includes('/api/documents?') && method === 'GET') {
        const res: ListDocumentsResponse = {
          items: DOCS,
          meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
        };
        return new Response(JSON.stringify(res), { status: 200 });
      }

      if (url.includes(`/api/documents/${DOC_1_ID}/versions`) && method === 'GET') {
        const res: ListDocumentVersionsResponse = {
          items: VERSIONS,
          meta: { page: 1, limit: 100, total: 2, totalPages: 1 },
        };
        return new Response(JSON.stringify(res), { status: 200 });
      }

      if (url.endsWith('/api/conversations?page=1&limit=50') && method === 'GET') {
        const res: ListConversationsResponse = {
          items: conversations,
          meta: { page: 1, limit: 50, total: conversations.length, totalPages: 1 },
        };
        return new Response(JSON.stringify(res), { status: 200 });
      }

      if (url.endsWith('/api/conversations') && method === 'POST') {
        const req = parsedBody as { documentId?: string | null; versionId?: string | null };
        const conv: ConversationSummary = {
          id: CONV_1_ID,
          title: 'Employee Handbook Q&A',
          selectedDocumentId: req.documentId ?? null,
          selectedVersionId: req.versionId ?? null,
          createdAt: '2026-12-12T10:10:00.000Z',
          updatedAt: '2026-12-12T10:10:00.000Z',
        };
        conversations = [conv];
        return new Response(JSON.stringify(conv), { status: 201 });
      }

      if (url.endsWith(`/api/conversations/${CONV_1_ID}/selection`) && method === 'PATCH') {
        const req = parsedBody as { documentId: string | null; versionId: string | null };
        const updated: ConversationSummary = {
          id: CONV_1_ID,
          title: 'Employee Handbook Q&A',
          selectedDocumentId: req.documentId,
          selectedVersionId: req.versionId,
          createdAt: '2026-12-12T10:10:00.000Z',
          updatedAt: '2026-12-12T10:11:00.000Z',
        };
        conversations = [updated];
        return new Response(JSON.stringify(updated), { status: 200 });
      }

      if (url.endsWith(`/api/conversations/${CONV_1_ID}/messages`) && method === 'POST') {
        const req = parsedBody as {
          content: string;
          documentId?: string | null;
          versionId?: string | null;
        };
        const targetVersionNumber = req.versionId === VER_1_ID ? 1 : 2;
        const targetVersionId = req.versionId === VER_1_ID ? VER_1_ID : VER_2_ID;
        messageSeq += 1;
        const suffix = String(messageSeq).padStart(12, '0');

        const userMessage: SendMessageResponse['userMessage'] = {
          id: `66666666-6666-4666-8666-${suffix}`,
          conversationId: CONV_1_ID,
          role: 'USER',
          content: req.content,
          citations: [],
          createdAt: '2026-12-12T10:12:00.000Z',
        };
        messageSeq += 1;
        const asstSuffix = String(messageSeq).padStart(12, '0');
        const assistantMessage: SendMessageResponse['assistantMessage'] = {
          id: `66666666-6666-4666-8666-${asstSuffix}`,
          conversationId: CONV_1_ID,
          role: 'ASSISTANT',
          content: `From **v${String(targetVersionNumber)}**: PTO accrues at 15 days per year.`,
          citations: [
            {
              id: `88888888-8888-4888-8888-${asstSuffix}`,
              chunkId: CHUNK_1_ID,
              documentId: DOC_1_ID,
              documentTitle: 'Employee Handbook',
              documentVersionId: targetVersionId,
              versionNumber: targetVersionNumber,
              pageStart: 2,
              pageEnd: 2,
              sourceRank: 1,
              similarityScore: 0.94,
              excerpt: 'PTO accrues at 15 days per year for full-time employees.',
            },
          ],
          createdAt: '2026-12-12T10:12:01.000Z',
        };
        messages = [...messages, userMessage, assistantMessage];
        const res: SendMessageResponse = {
          conversation: conversations[0]!,
          userMessage,
          assistantMessage,
          insufficientEvidence: false,
        };
        return new Response(JSON.stringify(res), { status: 200 });
      }

      if (url.endsWith(`/api/conversations/${CONV_1_ID}/messages`) && method === 'GET') {
        const res: ConversationMessagesResponse = {
          conversation: conversations[0]!,
          messages,
        };
        return new Response(JSON.stringify(res), { status: 200 });
      }

      if (url.includes('/source') && method === 'GET') {
        const versionId = url.includes(VER_1_ID) ? VER_1_ID : VER_2_ID;
        const versionNumber = versionId === VER_1_ID ? 1 : 2;
        const res: VersionSourceResponse = {
          versionId,
          documentId: DOC_1_ID,
          documentTitle: 'Employee Handbook',
          versionNumber,
          originalFilename: `handbook-v${String(versionNumber)}.pdf`,
          pageCount: 4,
          chunks: [
            {
              id: CHUNK_1_ID,
              chunkIndex: 0,
              content: 'Leave policy: PTO accrues at 15 days per year for full-time employees.',
              pageStart: 2,
              pageEnd: 2,
            },
          ],
        };
        return new Response(JSON.stringify(res), { status: 200 });
      }

      return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }), {
        status: 404,
      });
    }) as typeof fetch;

    render(
      <TestRouterProvider pathname="/chat">
        <ChatWorkspace />
      </TestRouterProvider>,
    );

    // 1. All-documents chat
    await waitFor(() => {
      assert.ok(screen.getByTestId('active-scope-indicator'));
    });
    assert.ok(
      screen
        .getByTestId('active-scope-indicator')
        .textContent?.includes('All documents (latest completed versions)'),
    );

    const composer = screen.getByLabelText('Ask a question');
    await user.type(composer, 'How much PTO do employees get?{Enter}');

    await waitFor(() => {
      assert.ok(screen.getByText('Sources (1)'));
    });
    // Sources are collapsed by default until clicked
    assert.equal(screen.queryByTestId('citation-card-88888888-8888-4888-8888-000000000002'), null);
    await user.click(screen.getByText('Sources (1)'));
    assert.ok(screen.getByTestId('citation-card-88888888-8888-4888-8888-000000000002'));

    // 2. Document-specific chat (latest v2)
    const addScopeTrigger = screen.getByTestId('chat-scope-add-trigger');
    await user.click(addScopeTrigger);
    await user.click(screen.getByTestId(`scope-doc-option-${DOC_1_ID}`));
    await waitFor(() => {
      assert.ok(screen.getByTestId(`scope-version-option-${VER_2_ID}`));
    });
    await user.click(screen.getByTestId(`scope-version-option-${VER_2_ID}`));

    await waitFor(() => {
      assert.ok(
        screen
          .getByTestId('active-scope-indicator')
          .textContent?.includes('Employee Handbook · v2 (exact version)'),
      );
    });

    // 3. Historical-version chat (v1)
    await user.click(screen.getByTestId(`scope-version-option-${VER_1_ID}`));
    await user.click(addScopeTrigger);

    await waitFor(() => {
      assert.ok(
        screen
          .getByTestId('active-scope-indicator')
          .textContent?.includes('Employee Handbook · v1 (exact version)'),
      );
    });

    await user.type(composer, 'What did v1 say about PTO?{Enter}');

    await waitFor(() => {
      const assistantMessages = screen.getAllByTestId('message-assistant');
      assert.equal(assistantMessages.length, 2);
      assert.ok(assistantMessages[1]?.textContent?.includes('From v1:'));
    });

    // 4. Citation opens source viewer at cited page/chunk, and Escape closes it
    const sourceToggles = screen.getAllByRole('button', { name: /Sources \(/i });
    await user.click(sourceToggles[1]!);
    const citationButton = screen.getByTestId('citation-card-88888888-8888-4888-8888-000000000004');
    await user.click(citationButton);

    await waitFor(() => {
      assert.ok(screen.getByTestId('source-viewer'));
      assert.ok(screen.getByTestId('cited-source-chunk'));
    });
    assert.ok(screen.getByTestId('source-viewer').textContent?.includes('handbook-v1.pdf'));

    await user.keyboard('{Escape}');
    assert.equal(screen.queryByTestId('source-viewer'), null);

    // 5. Refresh restores conversation when conversationId is in URL
    cleanup();
    render(
      <TestRouterProvider pathname="/chat">
        <SearchParamsContext.Provider value={new URLSearchParams(`conversationId=${CONV_1_ID}`)}>
          <ChatWorkspace />
        </SearchParamsContext.Provider>
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText('How much PTO do employees get?'));
    });

    // 6. Accessibility landmarks & labels smoke check
    assert.ok(screen.getByRole('complementary', { name: 'Conversation history' }));
    assert.ok(screen.getByRole('region', { name: 'Chat workspace' }));
    assert.ok(screen.getByRole('group', { name: 'Retrieval scope selector' }));
    assert.ok(screen.getByRole('button', { name: 'Send message' }));
  });

  it('distinguishes insufficient-evidence no-answer from API/network errors', async () => {
    const user = userEvent.setup();
    let failNextPost = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url.includes('/api/documents?') && method === 'GET') {
        return new Response(
          JSON.stringify({
            items: DOCS,
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/api/conversations?page=1&limit=50') && method === 'GET') {
        return new Response(
          JSON.stringify({ items: [], meta: { page: 1, limit: 50, total: 0, totalPages: 1 } }),
          { status: 200 },
        );
      }

      if (url.endsWith('/api/conversations') && method === 'POST') {
        const conv: ConversationSummary = {
          id: CONV_1_ID,
          title: 'Test Chat',
          selectedDocumentId: null,
          selectedVersionId: null,
          createdAt: '2026-12-12T10:10:00.000Z',
          updatedAt: '2026-12-12T10:10:00.000Z',
        };
        return new Response(JSON.stringify(conv), { status: 201 });
      }

      if (url.endsWith(`/api/conversations/${CONV_1_ID}/messages`) && method === 'POST') {
        if (failNextPost) {
          return new Response(
            JSON.stringify({
              error: { code: 'RATE_LIMITED', message: 'Too many requests, retry soon.' },
            }),
            { status: 429 },
          );
        }

        const res: SendMessageResponse = {
          conversation: {
            id: CONV_1_ID,
            title: 'Test Chat',
            selectedDocumentId: null,
            selectedVersionId: null,
            createdAt: '2026-12-12T10:10:00.000Z',
            updatedAt: '2026-12-12T10:12:00.000Z',
          },
          userMessage: {
            id: USER_MSG_ID,
            conversationId: CONV_1_ID,
            role: 'USER',
            content: 'What is the secret launch date?',
            citations: [],
            createdAt: '2026-12-12T10:12:00.000Z',
          },
          assistantMessage: {
            id: ASST_MSG_ID,
            conversationId: CONV_1_ID,
            role: 'ASSISTANT',
            content: 'I could not find enough evidence in the selected documents.',
            citations: [],
            createdAt: '2026-12-12T10:12:01.000Z',
          },
          insufficientEvidence: true,
        };
        return new Response(JSON.stringify(res), { status: 200 });
      }

      return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }), {
        status: 404,
      });
    }) as typeof fetch;

    render(
      <TestRouterProvider pathname="/chat">
        <ChatWorkspace />
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByLabelText('Ask a question'));
    });

    const composer = screen.getByLabelText('Ask a question');
    await user.type(composer, 'What is the secret launch date?{Enter}');

    await waitFor(() => {
      assert.ok(screen.getByText('Insufficient evidence'));
    });
    assert.equal(screen.queryByRole('alert'), null);

    // Now trigger an API failure and verify it renders an error alert instead of a no-answer message
    failNextPost = true;
    await user.type(composer, 'Try again{Enter}');

    await waitFor(() => {
      assert.ok(screen.getByRole('alert'));
    });
    assert.ok(screen.getByText('Request failed'));
    assert.ok(screen.getByRole('button', { name: 'Retry' }));
  });
});
