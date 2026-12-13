import {
  ensureDomEnvironment,
  TestRouterProvider,
  type RecordedNavigation,
} from '@/test/dom-setup';
import type { DocumentVersion, VersionStatus } from '@virallens/shared';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthGuard } from '@/components/auth/auth-guard';
import { AuthProvider } from '@/components/auth/auth-provider';
import { DocumentLibrary } from './document-library';

ensureDomEnvironment();

interface StoredDoc {
  id: string;
  userId: string;
  title: string;
  currentVersionId: string | null;
  createdAt: string;
  updatedAt: string;
  versions: DocumentVersion[];
}

function parseCookieHeader(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    result[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return result;
}

function readRawBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

describe('Documents E2E and session isolation flows', () => {
  const USER_A = {
    id: '11111111-1111-4111-8111-11111111111a',
    name: 'Alice',
    email: 'alice@example.com',
    createdAt: '2026-12-12T09:00:00.000Z',
    updatedAt: '2026-12-12T09:00:00.000Z',
  };
  const USER_B = {
    id: '11111111-1111-4111-8111-11111111111b',
    name: 'Bob',
    email: 'bob@example.com',
    createdAt: '2026-12-12T09:00:00.000Z',
    updatedAt: '2026-12-12T09:00:00.000Z',
  };

  let docs = new Map<string, StoredDoc>();
  let versionPollCounts = new Map<string, number>();
  let failNextVersionUpload = false;
  let activeSessionUser: typeof USER_A | typeof USER_B | null = null;
  let serverUrl = '';
  let closeServer: () => Promise<void>;
  let originalFetch: typeof fetch;
  let originalApiUrl: string | undefined;

  before(async () => {
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const origin = req.headers.origin ?? 'http://localhost:3000';
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token');
      res.setHeader('Content-Type', 'application/json');

      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      const url = new URL(req.url ?? '/', 'http://localhost');
      const cookies = parseCookieHeader(req.headers.cookie);

      if (url.pathname === '/api/auth/me' && req.method === 'GET') {
        if (!activeSessionUser || cookies.virallens_session !== activeSessionUser.id) {
          res.statusCode = 401;
          res.end(
            JSON.stringify({
              error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
            }),
          );
          return;
        }
        res.statusCode = 200;
        res.end(JSON.stringify({ user: activeSessionUser }));
        return;
      }

      if (!activeSessionUser || cookies.virallens_session !== activeSessionUser.id) {
        res.statusCode = 401;
        res.end(
          JSON.stringify({
            error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
          }),
        );
        return;
      }

      if (url.pathname === '/api/documents' && req.method === 'GET') {
        const userDocs = Array.from(docs.values())
          .filter((d) => d.userId === activeSessionUser!.id)
          .map((d) => ({
            id: d.id,
            title: d.title,
            currentVersionId: d.currentVersionId,
            currentVersion:
              d.versions.find((v) => v.id === d.currentVersionId) ??
              d.versions[d.versions.length - 1] ??
              null,
            createdAt: d.createdAt,
            updatedAt: d.updatedAt,
          }));
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            items: userDocs,
            meta: {
              page: 1,
              limit: 50,
              total: userDocs.length,
              totalPages: userDocs.length > 0 ? 1 : 0,
            },
          }),
        );
        return;
      }

      if (url.pathname === '/api/documents' && req.method === 'POST') {
        if (cookies.virallens_csrf !== req.headers['x-csrf-token']) {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'CSRF mismatch' } }));
          return;
        }
        await readRawBody(req);
        const now = new Date().toISOString();
        const docId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
        const verId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
        const jobId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
        const version: DocumentVersion = {
          id: verId,
          documentId: docId,
          versionNumber: 1,
          originalFilename: 'e2e-spec.pdf',
          mimeType: 'application/pdf',
          fileSizeBytes: 1024,
          checksum: 'deadbeef',
          pageCount: null,
          status: 'UPLOADED',
          errorMessage: null,
          createdAt: now,
          processedAt: null,
        };
        const doc: StoredDoc = {
          id: docId,
          userId: activeSessionUser.id,
          title: 'e2e-spec',
          currentVersionId: null,
          createdAt: now,
          updatedAt: now,
          versions: [version],
        };
        docs.set(docId, doc);
        versionPollCounts.set(verId, 0);

        res.statusCode = 201;
        res.end(
          JSON.stringify({
            document: {
              id: doc.id,
              title: doc.title,
              currentVersionId: null,
              currentVersion: version,
              createdAt: doc.createdAt,
              updatedAt: doc.updatedAt,
            },
            version,
            job: {
              id: jobId,
              documentVersionId: verId,
              status: 'PENDING',
              attempts: 0,
              errorMessage: null,
              startedAt: null,
              completedAt: null,
              createdAt: now,
            },
          }),
        );
        return;
      }

      const versionsPostMatch = /^\/api\/documents\/([^/]+)\/versions$/.exec(url.pathname);
      if (versionsPostMatch && req.method === 'POST') {
        const docId = versionsPostMatch[1]!;
        const doc = docs.get(docId);
        if (!doc || doc.userId !== activeSessionUser.id) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Document not found' } }));
          return;
        }
        await readRawBody(req);
        const now = new Date().toISOString();
        const verNum = doc.versions.length + 1;
        const verId = `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb${String(verNum)}`;
        const jobId = `cccccccc-cccc-4ccc-8ccc-ccccccccccc${String(verNum)}`;
        const version: DocumentVersion = {
          id: verId,
          documentId: doc.id,
          versionNumber: verNum,
          originalFilename: `e2e-spec-v${String(verNum)}.pdf`,
          mimeType: 'application/pdf',
          fileSizeBytes: 2048,
          checksum: 'cafebabe',
          pageCount: null,
          status: 'UPLOADED',
          errorMessage: null,
          createdAt: now,
          processedAt: null,
        };
        doc.versions.push(version);
        versionPollCounts.set(verId, 0);

        res.statusCode = 201;
        res.end(
          JSON.stringify({
            document: {
              id: doc.id,
              title: doc.title,
              currentVersionId: doc.currentVersionId,
              currentVersion: doc.versions.find((v) => v.id === doc.currentVersionId) ?? version,
              createdAt: doc.createdAt,
              updatedAt: doc.updatedAt,
            },
            version,
            job: {
              id: jobId,
              documentVersionId: verId,
              status: 'PENDING',
              attempts: 0,
              errorMessage: null,
              startedAt: null,
              completedAt: null,
              createdAt: now,
            },
          }),
        );
        return;
      }

      const detailMatch = /^\/api\/documents\/([^/]+)$/.exec(url.pathname);
      if (detailMatch && req.method === 'GET') {
        const docId = detailMatch[1]!;
        const doc = docs.get(docId);
        if (!doc || doc.userId !== activeSessionUser.id) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Document not found' } }));
          return;
        }
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            id: doc.id,
            title: doc.title,
            currentVersionId: doc.currentVersionId,
            versions: [...doc.versions].reverse(),
            createdAt: doc.createdAt,
            updatedAt: doc.updatedAt,
          }),
        );
        return;
      }

      // Deterministic worker status transition:
      // Poll 1 -> PROCESSING, Poll 2 -> COMPLETED (or FAILED if failNextVersionUpload is set for v2)
      const statusMatch = /^\/api\/versions\/([^/]+)\/status$/.exec(url.pathname);
      if (statusMatch && req.method === 'GET') {
        const verId = statusMatch[1]!;
        let foundDoc: StoredDoc | undefined;
        let foundVersion: DocumentVersion | undefined;
        for (const doc of docs.values()) {
          if (doc.userId !== activeSessionUser.id) continue;
          const v = doc.versions.find((item) => item.id === verId);
          if (v) {
            foundDoc = doc;
            foundVersion = v;
            break;
          }
        }
        if (!foundDoc || !foundVersion) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Version not found' } }));
          return;
        }

        const count = (versionPollCounts.get(verId) ?? 0) + 1;
        versionPollCounts.set(verId, count);

        let nextStatus: VersionStatus = foundVersion.status;
        if (count === 1 && foundVersion.status === 'UPLOADED') {
          nextStatus = 'PROCESSING';
        } else if (
          count >= 2 &&
          (foundVersion.status === 'UPLOADED' || foundVersion.status === 'PROCESSING')
        ) {
          if (failNextVersionUpload && foundVersion.versionNumber >= 2) {
            nextStatus = 'FAILED';
            foundVersion.errorMessage = 'Deterministic worker failure';
          } else {
            nextStatus = 'COMPLETED';
            foundVersion.pageCount = 5;
            foundVersion.processedAt = new Date().toISOString();
            foundDoc.currentVersionId = foundVersion.id;
          }
        }
        foundVersion.status = nextStatus;

        res.statusCode = 200;
        res.end(
          JSON.stringify({
            versionId: foundVersion.id,
            documentId: foundDoc.id,
            versionNumber: foundVersion.versionNumber,
            status: foundVersion.status,
            pageCount: foundVersion.pageCount,
            errorMessage: foundVersion.errorMessage,
            processedAt: foundVersion.processedAt,
            job: null,
          }),
        );
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    serverUrl = `http://127.0.0.1:${String(addr.port)}`;
    closeServer = () => new Promise((resolve) => server.close(() => resolve()));
  });

  after(async () => {
    await closeServer();
  });

  beforeEach(() => {
    docs = new Map();
    versionPollCounts = new Map();
    failNextVersionUpload = false;
    activeSessionUser = null;
    originalFetch = globalThis.fetch;
    originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
    process.env.NEXT_PUBLIC_API_URL = serverUrl;
    document.cookie = 'virallens_csrf=test-csrf; Path=/';

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (activeSessionUser) {
        headers.set(
          'Cookie',
          `virallens_session=${activeSessionUser.id}; virallens_csrf=test-csrf`,
        );
      }
      return originalFetch(input, { ...init, headers });
    };
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    if (originalApiUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_URL;
    } else {
      process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
    }
  });

  it('completes E2E upload, polls deterministic worker through PROCESSING to COMPLETED, and preserves v1 current when v2 fails', async () => {
    const user = userEvent.setup();
    activeSessionUser = USER_A;

    render(
      <TestRouterProvider pathname="/documents">
        <AuthProvider>
          <AuthGuard>
            <DocumentLibrary pollingConfig={{ initialDelayMs: 15, maxDelayMs: 30 }} />
          </AuthGuard>
        </AuthProvider>
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByTestId('library-empty'));
    });

    // Upload v1
    await user.click(screen.getByTestId('open-upload-button'));
    const fileInput = screen.getByLabelText(/document file/i);
    fireEvent.change(fileInput, {
      target: { files: [new File(['%PDF-1.4'], 'e2e-spec.pdf', { type: 'application/pdf' })] },
    });
    await user.click(screen.getByTestId('submit-upload-button'));

    // Transitions through deterministic worker to COMPLETED and marks v1 as Current
    await waitFor(() => {
      assert.ok(screen.getByTestId('doc-current-badge-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'));
    });
    assert.ok(screen.getByTestId('status-badge-COMPLETED'));

    // Polling should have stopped at count === 2
    const pollsAfterComplete = versionPollCounts.get('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1');
    assert.equal(pollsAfterComplete, 2);

    // Upload v2 configured to fail in deterministic worker
    failNextVersionUpload = true;
    await user.click(screen.getByTestId('doc-actions-menu-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'));
    await user.click(screen.getByTestId('upload-version-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'));
    const v2FileInput = screen.getByLabelText(/document file/i);
    fireEvent.change(v2FileInput, {
      target: { files: [new File(['%PDF-1.4'], 'e2e-spec-v2.pdf', { type: 'application/pdf' })] },
    });
    await user.click(screen.getByRole('button', { name: /upload version/i }));

    // Wait for v2 to reach FAILED
    await waitFor(() => {
      assert.ok(screen.getByTestId('status-badge-FAILED'));
    });

    // Open version history and verify v1 is still Current and v2 is FAILED (not Current)
    await user.click(screen.getByTestId('doc-actions-menu-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'));
    await user.click(screen.getByTestId('view-versions-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'));
    await waitFor(() => {
      assert.ok(screen.getByTestId('version-row-2'));
    });
    assert.ok(screen.getByTestId('current-version-badge-1'));
    assert.equal(screen.queryByTestId('current-version-badge-2'), null);
  });

  it('enforces user-session isolation: redirects unauthenticated users and isolates documents per user', async () => {
    const recorded: RecordedNavigation = { pushed: [], replaced: [] };

    // 1. Unauthenticated access redirects to /login
    render(
      <TestRouterProvider pathname="/documents" recorded={recorded}>
        <AuthProvider>
          <AuthGuard>
            <DocumentLibrary />
          </AuthGuard>
        </AuthProvider>
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(recorded.replaced.includes('/login?next=%2Fdocuments'));
    });
    assert.equal(screen.queryByTestId('document-library'), null);
    cleanup();

    // Seed one document for User A and one for User B
    const now = '2026-12-12T10:00:00.000Z';
    docs.set('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      userId: USER_A.id,
      title: 'Alice Private PDF',
      currentVersionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
      createdAt: now,
      updatedAt: now,
      versions: [
        {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
          documentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
          versionNumber: 1,
          originalFilename: 'alice.pdf',
          mimeType: 'application/pdf',
          fileSizeBytes: 512,
          checksum: null,
          pageCount: 3,
          status: 'COMPLETED',
          errorMessage: null,
          createdAt: now,
          processedAt: now,
        },
      ],
    });
    docs.set('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      userId: USER_B.id,
      title: 'Bob Private PDF',
      currentVersionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
      createdAt: now,
      updatedAt: now,
      versions: [
        {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
          documentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
          versionNumber: 1,
          originalFilename: 'bob.pdf',
          mimeType: 'application/pdf',
          fileSizeBytes: 512,
          checksum: null,
          pageCount: 4,
          status: 'COMPLETED',
          errorMessage: null,
          createdAt: now,
          processedAt: now,
        },
      ],
    });

    // 2. Authenticated as User A -> sees only Alice Private PDF
    activeSessionUser = USER_A;
    render(
      <TestRouterProvider pathname="/documents">
        <AuthProvider>
          <AuthGuard>
            <DocumentLibrary />
          </AuthGuard>
        </AuthProvider>
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText('Alice Private PDF'));
    });
    assert.equal(screen.queryByText('Bob Private PDF'), null);
    cleanup();

    // 3. Authenticated as User B -> sees only Bob Private PDF
    activeSessionUser = USER_B;
    render(
      <TestRouterProvider pathname="/documents">
        <AuthProvider>
          <AuthGuard>
            <DocumentLibrary />
          </AuthGuard>
        </AuthProvider>
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText('Bob Private PDF'));
    });
    assert.equal(screen.queryByText('Alice Private PDF'), null);
  });
});
