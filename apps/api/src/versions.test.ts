import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from './app.js';
import { InMemoryAuthStore } from './auth/store.js';
import { InMemoryDocumentStore } from './documents/store.js';

const TEST_ORIGIN = 'http://localhost:3000';

function extractCookieHeader(response: Response): string {
  const setCookies = response.headers.getSetCookie();
  return setCookies.map((c) => c.split(';')[0] ?? '').join('; ');
}

describe('Versions Source API', () => {
  const authStore = new InMemoryAuthStore();
  const documentStore = new InMemoryDocumentStore();
  const app = createApp({
    authStore,
    documentStore,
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
});
