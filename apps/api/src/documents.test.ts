import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import {
  apiErrorResponseSchema,
  deleteDocumentResponseSchema,
  documentDetailSchema,
  documentUploadResponseSchema,
  listDocumentsResponseSchema,
  listDocumentVersionsResponseSchema,
  versionStatusResponseSchema,
} from '@virallens/shared';
import type {
  DownloadObjectResult,
  StorageHealthCheckResult,
  StorageService,
  UploadObjectInput,
  UploadObjectResult,
} from '@virallens/storage';
import { createApp, type CreateAppOptions } from './app.js';
import { InMemoryAuthStore } from './auth/store.js';
import { InMemoryDocumentStore } from './documents/store.js';

class InMemoryStorageService implements StorageService {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();
  readonly deletedKeys: string[] = [];
  failNextUploadError: Error | null = null;
  failNextDeleteError: Error | null = null;

  async upload(input: UploadObjectInput): Promise<UploadObjectResult> {
    if (this.failNextUploadError) {
      const err = this.failNextUploadError;
      this.failNextUploadError = null;
      throw err;
    }

    const key = input.key ?? `documents/generated-${String(this.objects.size + 1)}`;
    const body = Buffer.isBuffer(input.body)
      ? Buffer.from(input.body)
      : input.body instanceof Uint8Array
        ? Buffer.from(input.body)
        : Buffer.alloc(0);

    this.objects.set(key, {
      body,
      contentType: input.contentType,
    });

    return {
      key,
      contentLength: body.length,
    };
  }

  async download(key: string): Promise<DownloadObjectResult> {
    const obj = this.objects.get(key);
    if (!obj) {
      throw new Error(`Missing object: ${key}`);
    }
    return {
      key,
      body: Readable.from(obj.body),
      contentType: obj.contentType,
      contentLength: obj.body.length,
    };
  }

  async delete(key: string): Promise<void> {
    if (this.failNextDeleteError) {
      const err = this.failNextDeleteError;
      this.failNextDeleteError = null;
      throw err;
    }
    this.deletedKeys.push(key);
    this.objects.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async checkHealth(): Promise<StorageHealthCheckResult> {
    return { ok: true, bucket: 'test-bucket' };
  }
}

interface TestServer {
  baseUrl: string;
  documentStore: InMemoryDocumentStore;
  storageService: InMemoryStorageService;
  close: () => Promise<void>;
}

async function startTestServer(options: CreateAppOptions = {}): Promise<TestServer> {
  const authStore = options.authStore ?? new InMemoryAuthStore();
  const documentStore =
    (options.documentStore as InMemoryDocumentStore | undefined) ?? new InMemoryDocumentStore();
  const storageService =
    (options.storageService as InMemoryStorageService | undefined) ?? new InMemoryStorageService();

  const app = createApp({
    authStore,
    documentStore,
    storageService,
    authConfig: {
      bcryptCost: 4,
      ...options.authConfig,
    },
    documentConfig: {
      maxUploadSizeBytes: 1024,
      ...options.documentConfig,
    },
  });

  const server = app.listen(0);
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
    documentStore,
    storageService,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

function getSetCookieHeaders(response: Response): string[] {
  const headersWithSetCookie = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  if (typeof headersWithSetCookie.getSetCookie === 'function') {
    return headersWithSetCookie.getSetCookie();
  }
  const single = response.headers.get('set-cookie');
  return single ? [single] : [];
}

function extractCookieValue(setCookies: string[], name: string): string | undefined {
  for (const header of setCookies) {
    const firstPart = header.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eqIndex = firstPart.indexOf('=');
    if (eqIndex <= 0) continue;
    if (firstPart.slice(0, eqIndex) === name) {
      return decodeURIComponent(firstPart.slice(eqIndex + 1));
    }
  }
  return undefined;
}

interface AuthenticatedUser {
  cookieHeader: string;
  csrfToken: string;
}

async function signupUser(
  baseUrl: string,
  email: string,
  name = 'Test User',
): Promise<AuthenticatedUser> {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name,
      email,
      password: 'super-secure-password',
    }),
  });
  assert.equal(res.status, 201);
  const setCookies = getSetCookieHeaders(res);
  const session = extractCookieValue(setCookies, 'virallens_session');
  const csrfToken = extractCookieValue(setCookies, 'virallens_csrf');
  assert.ok(session);
  assert.ok(csrfToken);
  return {
    cookieHeader: `virallens_session=${session}; virallens_csrf=${csrfToken}`,
    csrfToken,
  };
}

function makePdfBuffer(label = 'sample'): Buffer {
  return Buffer.from(`%PDF-1.7\n% ${label}\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n`);
}

function createPdfFormData(options: {
  content: Buffer;
  filename: string;
  mimeType: string;
  title?: string;
}): FormData {
  const form = new FormData();
  const bytes = new Uint8Array(options.content);
  const blob = new Blob([bytes], { type: options.mimeType });
  form.append('file', blob, options.filename);
  if (options.title !== undefined) {
    form.append('title', options.title);
  }
  return form;
}

describe('Document and Version API', () => {
  it('uploads a first PDF, computes checksum, uses opaque storage key, and creates version 1 + pending job', async () => {
    const server = await startTestServer();
    try {
      const user = await signupUser(server.baseUrl, 'alice@example.com');
      const pdfBytes = makePdfBuffer('v1-content');
      const expectedChecksum = createHash('sha256').update(pdfBytes).digest('hex');

      const uploadRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: {
          cookie: user.cookieHeader,
          'x-csrf-token': user.csrfToken,
        },
        body: createPdfFormData({
          content: pdfBytes,
          filename: 'Quarterly Report 2026.pdf',
          mimeType: 'application/pdf',
          title: 'Quarterly Report',
        }),
      });

      assert.equal(uploadRes.status, 201);
      const body = documentUploadResponseSchema.parse(await uploadRes.json());
      assert.equal(body.document.title, 'Quarterly Report');
      assert.equal(body.document.currentVersionId, null);
      assert.equal(body.document.currentVersion, null);
      assert.equal(body.version.versionNumber, 1);
      assert.equal(body.version.originalFilename, 'Quarterly Report 2026.pdf');
      assert.equal(body.version.mimeType, 'application/pdf');
      assert.equal(body.version.fileSizeBytes, pdfBytes.length);
      assert.equal(body.version.checksum, expectedChecksum);
      assert.equal(body.version.status, 'UPLOADED');
      assert.equal(body.job.status, 'PENDING');
      assert.equal(body.job.documentVersionId, body.version.id);

      // Response never exposes storageKey or raw file bytes
      assert.equal('storageKey' in body.version, false);
      assert.equal(server.storageService.objects.size, 1);
      const [storedKey, storedObj] = Array.from(server.storageService.objects.entries())[0]!;
      assert.match(storedKey, /^documents\/[0-9a-f-]{36}$/);
      assert.equal(storedKey.includes('Quarterly'), false);
      assert.equal(Buffer.compare(storedObj.body, pdfBytes), 0);
    } finally {
      await server.close();
    }
  });

  it('creates version 2 on re-upload, preserves version 1, and does not promote currentVersionId', async () => {
    const server = await startTestServer();
    try {
      const user = await signupUser(server.baseUrl, 'bob@example.com');

      const firstRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: makePdfBuffer('first'),
          filename: 'handbook.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(firstRes.status, 201);
      const firstBody = documentUploadResponseSchema.parse(await firstRes.json());

      const secondRes = await fetch(
        `${server.baseUrl}/api/documents/${firstBody.document.id}/versions`,
        {
          method: 'POST',
          headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
          body: createPdfFormData({
            content: makePdfBuffer('second-updated'),
            filename: 'handbook-v2.pdf',
            mimeType: 'application/pdf',
          }),
        },
      );
      assert.equal(secondRes.status, 201);
      const secondBody = documentUploadResponseSchema.parse(await secondRes.json());
      assert.equal(secondBody.document.id, firstBody.document.id);
      assert.equal(secondBody.document.currentVersionId, null);
      assert.equal(secondBody.version.versionNumber, 2);
      assert.equal(secondBody.version.status, 'UPLOADED');

      const detailRes = await fetch(`${server.baseUrl}/api/documents/${firstBody.document.id}`, {
        headers: { cookie: user.cookieHeader },
      });
      assert.equal(detailRes.status, 200);
      const detail = documentDetailSchema.parse(await detailRes.json());
      assert.equal(detail.versions.length, 2);
      assert.deepEqual(
        detail.versions.map((v) => v.versionNumber),
        [2, 1],
      );

      const listVersionsRes = await fetch(
        `${server.baseUrl}/api/documents/${firstBody.document.id}/versions?page=1&limit=1`,
        { headers: { cookie: user.cookieHeader } },
      );
      assert.equal(listVersionsRes.status, 200);
      const pagedVersions = listDocumentVersionsResponseSchema.parse(await listVersionsRes.json());
      assert.equal(pagedVersions.items.length, 1);
      assert.equal(pagedVersions.meta.total, 2);
      assert.equal(pagedVersions.meta.totalPages, 2);
    } finally {
      await server.close();
    }
  });

  it('allocates unique sequential version numbers under concurrent uploads', async () => {
    const server = await startTestServer();
    try {
      const user = await signupUser(server.baseUrl, 'concurrent@example.com');

      const firstRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: makePdfBuffer('base'),
          filename: 'spec.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(firstRes.status, 201);
      const firstBody = documentUploadResponseSchema.parse(await firstRes.json());

      const responses = await Promise.all(
        ['a', 'b', 'c'].map((suffix) =>
          fetch(`${server.baseUrl}/api/documents/${firstBody.document.id}/versions`, {
            method: 'POST',
            headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
            body: createPdfFormData({
              content: makePdfBuffer(`concurrent-${suffix}`),
              filename: `spec-${suffix}.pdf`,
              mimeType: 'application/pdf',
            }),
          }),
        ),
      );

      const versionNumbers: number[] = [];
      for (const res of responses) {
        assert.equal(res.status, 201);
        const parsed = documentUploadResponseSchema.parse(await res.json());
        versionNumbers.push(parsed.version.versionNumber);
      }

      versionNumbers.sort((a, b) => a - b);
      assert.deepEqual(versionNumbers, [2, 3, 4]);
    } finally {
      await server.close();
    }
  });

  it('rejects spoofed content, unsupported extensions/MIME types, empty files, and oversized files', async () => {
    const server = await startTestServer({
      documentConfig: { maxUploadSizeBytes: 256 },
    });
    try {
      const user = await signupUser(server.baseUrl, 'validator@example.com');

      // 1. Spoofed PDF (HTML disguised as .pdf + application/pdf)
      const spoofedRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: Buffer.from('<html><body>not a pdf</body></html>'),
          filename: 'spoofed.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(spoofedRes.status, 415);
      const spoofedErr = apiErrorResponseSchema.parse(await spoofedRes.json());
      assert.equal(spoofedErr.error.code, 'UNSUPPORTED_MEDIA_TYPE');

      // 2. Wrong extension (.txt) even with PDF magic bytes
      const wrongExtRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: makePdfBuffer('valid-bytes'),
          filename: 'notes.txt',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(wrongExtRes.status, 415);

      // 3. Wrong MIME type
      const wrongMimeRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: makePdfBuffer('valid-bytes'),
          filename: 'notes.pdf',
          mimeType: 'text/plain',
        }),
      });
      assert.equal(wrongMimeRes.status, 415);

      // 4. Empty file
      const emptyRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: Buffer.alloc(0),
          filename: 'empty.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(emptyRes.status, 400);

      // 5. Oversized file (> 256 bytes)
      const oversizedBytes = Buffer.concat([makePdfBuffer('big'), Buffer.alloc(300, 0x20)]);
      const oversizedRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: oversizedBytes,
          filename: 'oversized.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(oversizedRes.status, 413);
      const oversizedErr = apiErrorResponseSchema.parse(await oversizedRes.json());
      assert.equal(oversizedErr.error.code, 'PAYLOAD_TOO_LARGE');

      // None of the rejected uploads touched object storage
      assert.equal(server.storageService.objects.size, 0);
    } finally {
      await server.close();
    }
  });

  it('enforces user ownership across list, read, version upload, and status endpoints', async () => {
    const server = await startTestServer();
    try {
      const owner = await signupUser(server.baseUrl, 'owner@example.com');
      const attacker = await signupUser(server.baseUrl, 'attacker@example.com');

      const createRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: owner.cookieHeader, 'x-csrf-token': owner.csrfToken },
        body: createPdfFormData({
          content: makePdfBuffer('private-doc'),
          filename: 'private.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(createRes.status, 201);
      const created = documentUploadResponseSchema.parse(await createRes.json());

      // Unauthenticated request is rejected
      const unauthRes = await fetch(`${server.baseUrl}/api/documents`);
      assert.equal(unauthRes.status, 401);

      // Attacker lists only their own documents (0)
      const attackerListRes = await fetch(`${server.baseUrl}/api/documents`, {
        headers: { cookie: attacker.cookieHeader },
      });
      assert.equal(attackerListRes.status, 200);
      const attackerList = listDocumentsResponseSchema.parse(await attackerListRes.json());
      assert.equal(attackerList.items.length, 0);
      assert.equal(attackerList.meta.total, 0);

      // Attacker cannot read owner's document, versions, or version status
      const attackerDocRes = await fetch(`${server.baseUrl}/api/documents/${created.document.id}`, {
        headers: { cookie: attacker.cookieHeader },
      });
      assert.equal(attackerDocRes.status, 404);

      const attackerVersionsRes = await fetch(
        `${server.baseUrl}/api/documents/${created.document.id}/versions`,
        { headers: { cookie: attacker.cookieHeader } },
      );
      assert.equal(attackerVersionsRes.status, 404);

      const attackerStatusRes = await fetch(
        `${server.baseUrl}/api/versions/${created.version.id}/status`,
        { headers: { cookie: attacker.cookieHeader } },
      );
      assert.equal(attackerStatusRes.status, 404);

      // Attacker cannot upload a new version to owner's document
      const attackerUploadRes = await fetch(
        `${server.baseUrl}/api/documents/${created.document.id}/versions`,
        {
          method: 'POST',
          headers: { cookie: attacker.cookieHeader, 'x-csrf-token': attacker.csrfToken },
          body: createPdfFormData({
            content: makePdfBuffer('hijack'),
            filename: 'hijack.pdf',
            mimeType: 'application/pdf',
          }),
        },
      );
      assert.equal(attackerUploadRes.status, 404);
      assert.equal(server.storageService.objects.size, 1);

      // Owner can read their own version status
      const ownerStatusRes = await fetch(
        `${server.baseUrl}/api/versions/${created.version.id}/status`,
        { headers: { cookie: owner.cookieHeader } },
      );
      assert.equal(ownerStatusRes.status, 200);
      const statusBody = versionStatusResponseSchema.parse(await ownerStatusRes.json());
      assert.equal(statusBody.versionId, created.version.id);
      assert.equal(statusBody.status, 'UPLOADED');
      assert.equal(statusBody.job?.status, 'PENDING');
    } finally {
      await server.close();
    }
  });

  it('does not leave a falsely successful version when storage fails and cleans up on DB failure', async () => {
    const server = await startTestServer();
    try {
      const user = await signupUser(server.baseUrl, 'resilience@example.com');

      // 1. Storage upload failure -> 503 and no DB records created
      server.storageService.failNextUploadError = new Error(
        'S3 failure with secretAccessKey=supersecret',
      );
      const failedStorageRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: makePdfBuffer('will-fail'),
          filename: 'fail.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(failedStorageRes.status, 503);
      const storageErrText = await failedStorageRes.text();
      assert.equal(storageErrText.includes('supersecret'), false);

      const listAfterFail = listDocumentsResponseSchema.parse(
        await (
          await fetch(`${server.baseUrl}/api/documents`, {
            headers: { cookie: user.cookieHeader },
          })
        ).json(),
      );
      assert.equal(listAfterFail.items.length, 0);

      // 2. DB failure after storage upload -> compensating storage delete runs
      const origCreate = server.documentStore.createDocumentWithInitialVersion.bind(
        server.documentStore,
      );
      server.documentStore.createDocumentWithInitialVersion = async () => {
        throw new Error('Simulated DB write failure');
      };

      const failedDbRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: makePdfBuffer('db-fail'),
          filename: 'db-fail.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(failedDbRes.status, 500);
      assert.equal(server.storageService.objects.size, 0);
      assert.equal(server.storageService.deletedKeys.length, 1);

      server.documentStore.createDocumentWithInitialVersion = origCreate;
    } finally {
      await server.close();
    }
  });

  it('permits duplicate checksums as distinct sequential versions with separate opaque storage keys', async () => {
    const server = await startTestServer();
    try {
      const user = await signupUser(server.baseUrl, 'dedup@example.com');
      const identicalPdf = makePdfBuffer('identical-content');

      const v1Res = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: identicalPdf,
          filename: 'report.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(v1Res.status, 201);
      const v1 = documentUploadResponseSchema.parse(await v1Res.json());

      const v2Res = await fetch(`${server.baseUrl}/api/documents/${v1.document.id}/versions`, {
        method: 'POST',
        headers: { cookie: user.cookieHeader, 'x-csrf-token': user.csrfToken },
        body: createPdfFormData({
          content: identicalPdf,
          filename: 'report.pdf',
          mimeType: 'application/pdf',
        }),
      });
      assert.equal(v2Res.status, 201);
      const v2 = documentUploadResponseSchema.parse(await v2Res.json());

      assert.equal(v2.version.versionNumber, 2);
      assert.equal(v2.version.checksum, v1.version.checksum);
      assert.equal(server.storageService.objects.size, 2);
    } finally {
      await server.close();
    }
  });

  it('deletes a document, removes storage objects, enforces ownership, and is idempotent', async () => {
    const server = await startTestServer();
    try {
      const owner = await signupUser(server.baseUrl, 'delete-owner@example.com');
      const other = await signupUser(server.baseUrl, 'delete-other@example.com');

      const uploadRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: owner.cookieHeader, 'x-csrf-token': owner.csrfToken },
        body: createPdfFormData({
          content: makePdfBuffer('delete-me'),
          filename: 'delete-me.pdf',
          mimeType: 'application/pdf',
          title: 'Delete Me',
        }),
      });
      assert.equal(uploadRes.status, 201);
      const uploaded = documentUploadResponseSchema.parse(await uploadRes.json());
      assert.equal(server.storageService.objects.size, 1);

      // Cross-user delete attempt returns 404 and leaves document/storage intact.
      const crossDeleteRes = await fetch(
        `${server.baseUrl}/api/documents/${uploaded.document.id}`,
        {
          method: 'DELETE',
          headers: { cookie: other.cookieHeader, 'x-csrf-token': other.csrfToken },
        },
      );
      assert.equal(crossDeleteRes.status, 404);
      assert.equal(server.storageService.objects.size, 1);

      // Owner deletes document.
      const deleteRes = await fetch(`${server.baseUrl}/api/documents/${uploaded.document.id}`, {
        method: 'DELETE',
        headers: { cookie: owner.cookieHeader, 'x-csrf-token': owner.csrfToken },
      });
      assert.equal(deleteRes.status, 200);
      const deletedPayload = deleteDocumentResponseSchema.parse(await deleteRes.json());
      assert.equal(deletedPayload.documentId, uploaded.document.id);
      assert.equal(deletedPayload.deleted, true);
      assert.equal(deletedPayload.storageObjectsPendingCleanup, false);
      assert.equal(deletedPayload.status, 'COMPLETED');
      assert.equal(server.storageService.objects.size, 0);

      // Document is no longer listed or accessible.
      const detailRes = await fetch(`${server.baseUrl}/api/documents/${uploaded.document.id}`, {
        headers: { cookie: owner.cookieHeader },
      });
      assert.equal(detailRes.status, 404);

      // Deletion status endpoint reports COMPLETED.
      const statusRes = await fetch(
        `${server.baseUrl}/api/documents/${uploaded.document.id}/deletion-status`,
        {
          headers: { cookie: owner.cookieHeader },
        },
      );
      assert.equal(statusRes.status, 200);
      const statusPayload = deleteDocumentResponseSchema.parse(await statusRes.json());
      assert.equal(statusPayload.status, 'COMPLETED');

      // Repeated DELETE is idempotent.
      const repeatRes = await fetch(`${server.baseUrl}/api/documents/${uploaded.document.id}`, {
        method: 'DELETE',
        headers: { cookie: owner.cookieHeader, 'x-csrf-token': owner.csrfToken },
      });
      assert.equal(repeatRes.status, 200);
      const repeatPayload = deleteDocumentResponseSchema.parse(await repeatRes.json());
      assert.equal(repeatPayload.status, 'COMPLETED');
    } finally {
      await server.close();
    }
  });

  it('reports partial storage failure as 202 and completes on retry', async () => {
    const server = await startTestServer();
    try {
      const owner = await signupUser(server.baseUrl, 'retry-del@example.com');
      const uploadRes = await fetch(`${server.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { cookie: owner.cookieHeader, 'x-csrf-token': owner.csrfToken },
        body: createPdfFormData({
          content: makePdfBuffer('retry-storage'),
          filename: 'retry.pdf',
          mimeType: 'application/pdf',
          title: 'Retry Storage',
        }),
      });
      assert.equal(uploadRes.status, 201);
      const uploaded = documentUploadResponseSchema.parse(await uploadRes.json());

      server.storageService.failNextDeleteError = new Error('S3 timeout');
      const firstDeleteRes = await fetch(
        `${server.baseUrl}/api/documents/${uploaded.document.id}`,
        {
          method: 'DELETE',
          headers: { cookie: owner.cookieHeader, 'x-csrf-token': owner.csrfToken },
        },
      );
      assert.equal(firstDeleteRes.status, 202);
      const firstPayload = deleteDocumentResponseSchema.parse(await firstDeleteRes.json());
      assert.equal(firstPayload.deleted, true);
      assert.equal(firstPayload.storageObjectsPendingCleanup, true);
      assert.equal(firstPayload.status, 'FAILED');
      assert.equal(firstPayload.attempts, 1);
      assert.equal(server.storageService.objects.size, 1);

      // Document is already hidden from read endpoints.
      const listRes = await fetch(`${server.baseUrl}/api/documents`, {
        headers: { cookie: owner.cookieHeader },
      });
      assert.equal(listRes.status, 200);
      const listed = listDocumentsResponseSchema.parse(await listRes.json());
      assert.equal(listed.items.length, 0);

      // Retry completes storage cleanup.
      const retryRes = await fetch(`${server.baseUrl}/api/documents/${uploaded.document.id}`, {
        method: 'DELETE',
        headers: { cookie: owner.cookieHeader, 'x-csrf-token': owner.csrfToken },
      });
      assert.equal(retryRes.status, 200);
      const retryPayload = deleteDocumentResponseSchema.parse(await retryRes.json());
      assert.equal(retryPayload.storageObjectsPendingCleanup, false);
      assert.equal(retryPayload.status, 'COMPLETED');
      assert.equal(server.storageService.objects.size, 0);
    } finally {
      await server.close();
    }
  });
});
