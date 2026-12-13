import type { StorageService } from '@virallens/storage';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.js';
import { InMemoryAuthStore } from './auth/store.js';
import { InMemoryDocumentStore } from './documents/store.js';

const TEST_ORIGIN = 'http://localhost:3000';

function extractCookieHeader(response: Response): string {
  const setCookies = response.headers.getSetCookie();
  return setCookies.map((c) => c.split(';')[0] ?? '').join('; ');
}

function extractCsrfToken(cookieHeader: string): string {
  const match = /(?:^|;\s*)([^=;]*csrf[^=]*)=([^;]+)/i.exec(cookieHeader);
  return match?.[2] ?? '';
}

describe('Versions Source API', () => {
  const authStore = new InMemoryAuthStore();
  const documentStore = new InMemoryDocumentStore();
  const pdfBytes = Buffer.from('%PDF-1.4\n%Mock PDF file content\n');
  const mockStorageService = {
    async download() {
      return {
        body: Readable.from([pdfBytes]),
        contentType: 'application/pdf',
        contentLength: pdfBytes.length,
      };
    },
    async delete() {
      return undefined;
    },
  } as unknown as StorageService;
  const app = createApp({
    authStore,
    documentStore,
    storageService: mockStorageService,
    authConfig: {
      allowedOrigins: [TEST_ORIGIN],
      bcryptCost: 4,
    },
  });

  const server = app.listen(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${String(port)}`;

  let ownerCookie = '';
  let otherCookie = '';
  let versionId = '';

  before(async () => {
    const ownerSignup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: TEST_ORIGIN },
      body: JSON.stringify({ email: 'owner-src@example.com', password: 'Password123!' }),
    });
    assert.equal(ownerSignup.status, 201);
    ownerCookie = extractCookieHeader(ownerSignup);
    const ownerBody = (await ownerSignup.json()) as { user: { id: string } };

    const otherSignup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: TEST_ORIGIN },
      body: JSON.stringify({ email: 'other-src@example.com', password: 'Password123!' }),
    });
    assert.equal(otherSignup.status, 201);
    otherCookie = extractCookieHeader(otherSignup);

    const created = await documentStore.createDocumentWithInitialVersion({
      userId: ownerBody.user.id,
      title: 'Private Spec',
      originalFilename: 'private.pdf',
      storageKey: 'docs/private.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 128,
      checksum: 'sum1',
    });
    versionId = created.version.id;
    documentStore.seedVersionChunks(versionId, [
      {
        id: randomUUID(),
        chunkIndex: 0,
        content: 'Confidential architecture details.',
        pageStart: 1,
        pageEnd: 1,
      },
    ]);
  });

  after(() => {
    server.close();
  });

  it('returns version source chunks to the owner and 404 to another user', async () => {
    const ownerRes = await fetch(`${baseUrl}/api/versions/${versionId}/source`, {
      headers: { cookie: ownerCookie },
    });

    assert.equal(ownerRes.status, 200);
    const body = (await ownerRes.json()) as {
      documentTitle: string;
      chunks: Array<{ content: string }>;
    };
    assert.equal(body.documentTitle, 'Private Spec');
    assert.equal(body.chunks.length, 1);

    const otherRes = await fetch(`${baseUrl}/api/versions/${versionId}/source`, {
      headers: { cookie: otherCookie },
    });

    assert.equal(otherRes.status, 404);
  });

  it('streams raw PDF bytes for the owner on GET /file and rejects other users', async () => {
    const ownerFileRes = await fetch(`${baseUrl}/api/versions/${versionId}/file`, {
      headers: { cookie: ownerCookie },
    });
    assert.equal(ownerFileRes.status, 200);
    assert.equal(ownerFileRes.headers.get('content-type'), 'application/pdf');
    const downloadedBuf = Buffer.from(await ownerFileRes.arrayBuffer());
    assert.equal(downloadedBuf.toString('utf8'), '%PDF-1.4\n%Mock PDF file content\n');

    const otherFileRes = await fetch(`${baseUrl}/api/versions/${versionId}/file`, {
      headers: { cookie: otherCookie },
    });
    assert.equal(otherFileRes.status, 404);
  });

  it('deletes a version for the owner and returns 404 for non-owners', async () => {
    const otherDeleteRes = await fetch(`${baseUrl}/api/versions/${versionId}`, {
      method: 'DELETE',
      headers: {
        cookie: otherCookie,
        origin: TEST_ORIGIN,
        'x-csrf-token': extractCsrfToken(otherCookie),
      },
    });
    assert.equal(otherDeleteRes.status, 404);

    const ownerDeleteRes = await fetch(`${baseUrl}/api/versions/${versionId}`, {
      method: 'DELETE',
      headers: {
        cookie: ownerCookie,
        origin: TEST_ORIGIN,
        'x-csrf-token': extractCsrfToken(ownerCookie),
      },
    });
    assert.equal(ownerDeleteRes.status, 200);
    const deleteBody = (await ownerDeleteRes.json()) as {
      documentId: string;
      versionId: string;
      deleted: boolean;
      currentVersionId: string | null;
    };
    assert.equal(deleteBody.deleted, true);
    assert.equal(deleteBody.versionId, versionId);
    assert.equal(deleteBody.currentVersionId, null);

    const afterDeleteRes = await fetch(`${baseUrl}/api/versions/${versionId}/source`, {
      headers: { cookie: ownerCookie },
    });
    assert.equal(afterDeleteRes.status, 404);
  });
});
