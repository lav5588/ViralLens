import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import {
  authResponseSchema,
  apiErrorResponseSchema,
  logoutResponseSchema,
} from '@virallens/shared';
import { createApp, type CreateAppOptions } from './app.js';
import { DEFAULT_BCRYPT_COST, resolveAuthConfig } from './auth/config.js';
import { hashPassword, verifyPassword } from './auth/password.js';
import { InMemoryAuthStore } from './auth/store.js';

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(options: CreateAppOptions = {}): Promise<TestServer> {
  const authStore = options.authStore ?? new InMemoryAuthStore();
  const app = createApp({
    authStore,
    authConfig: {
      bcryptCost: 4,
      ...options.authConfig,
    },
  });

  const server = app.listen(0);
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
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
    const cookieName = firstPart.slice(0, eqIndex);
    if (cookieName === name) {
      return decodeURIComponent(firstPart.slice(eqIndex + 1));
    }
  }
  return undefined;
}

describe('Authentication API', () => {
  it('uses an appropriate default bcrypt work factor', async () => {
    const config = resolveAuthConfig({}, {});
    assert.ok(config.bcryptCost >= 12);
    assert.equal(DEFAULT_BCRYPT_COST, 12);

    const hashed = await hashPassword('CorrectHorseBatteryStaple!', 4);
    assert.match(hashed, /^\$2[aby]\$04\$/);
    assert.equal(await verifyPassword('CorrectHorseBatteryStaple!', hashed), true);
    assert.equal(await verifyPassword('wrong-password', hashed), false);
  });

  it('signs up a user, stores a hashed password, and rejects duplicate emails', async () => {
    const store = new InMemoryAuthStore();
    const server = await startTestServer({ authStore: store });

    try {
      const signupRes = await fetch(`${server.baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Ada Lovelace',
          email: '  Ada.Lovelace@Example.COM ',
          password: 'super-secure-password',
        }),
      });

      assert.equal(signupRes.status, 201);
      const signupBody = authResponseSchema.parse(await signupRes.json());
      assert.equal(signupBody.user.email, 'ada.lovelace@example.com');
      assert.equal(signupBody.user.name, 'Ada Lovelace');
      assert.equal('passwordHash' in signupBody.user, false);

      const stored = await store.findUserByEmail('ada.lovelace@example.com');
      assert.ok(stored);
      assert.notEqual(stored.passwordHash, 'super-secure-password');
      assert.match(stored.passwordHash, /^\$2[aby]\$/);
      assert.equal(await verifyPassword('super-secure-password', stored.passwordHash), true);

      // Duplicate email (different casing/whitespace) returns 409 CONFLICT
      const dupRes = await fetch(`${server.baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'ada.lovelace@example.com',
          password: 'another-password-123',
        }),
      });

      assert.equal(dupRes.status, 409);
      const dupError = apiErrorResponseSchema.parse(await dupRes.json());
      assert.equal(dupError.error.code, 'CONFLICT');
    } finally {
      await server.close();
    }
  });

  it('logs in with valid credentials and returns generic 401 for wrong password or unknown email', async () => {
    const server = await startTestServer();

    try {
      const signupRes = await fetch(`${server.baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'user@example.com',
          password: 'correct-password-123',
        }),
      });
      assert.equal(signupRes.status, 201);

      const loginRes = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'USER@EXAMPLE.COM',
          password: 'correct-password-123',
        }),
      });
      assert.equal(loginRes.status, 200);
      const loginBody = authResponseSchema.parse(await loginRes.json());
      assert.equal(loginBody.user.email, 'user@example.com');

      const wrongPasswordRes = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'user@example.com',
          password: 'wrong-password',
        }),
      });
      assert.equal(wrongPasswordRes.status, 401);
      const wrongPasswordBody = apiErrorResponseSchema.parse(await wrongPasswordRes.json());

      const unknownEmailRes = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'nobody@example.com',
          password: 'wrong-password',
        }),
      });
      assert.equal(unknownEmailRes.status, 401);
      const unknownEmailBody = apiErrorResponseSchema.parse(await unknownEmailRes.json());

      assert.equal(wrongPasswordBody.error.code, 'UNAUTHORIZED');
      assert.equal(unknownEmailBody.error.code, 'UNAUTHORIZED');
      assert.equal(wrongPasswordBody.error.message, unknownEmailBody.error.message);
    } finally {
      await server.close();
    }
  });

  it('enforces authentication on GET /api/auth/me and invalidates sessions on logout', async () => {
    const server = await startTestServer();

    try {
      // Unauthenticated /me returns 401
      const unauthMe = await fetch(`${server.baseUrl}/api/auth/me`);
      assert.equal(unauthMe.status, 401);
      const unauthBody = apiErrorResponseSchema.parse(await unauthMe.json());
      assert.equal(unauthBody.error.code, 'UNAUTHORIZED');

      // Signup to obtain session + CSRF cookies
      const signupRes = await fetch(`${server.baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Grace Hopper',
          email: 'grace@example.com',
          password: 'compiler-password-123',
        }),
      });
      assert.equal(signupRes.status, 201);

      const setCookies = getSetCookieHeaders(signupRes);
      const sessionCookie = extractCookieValue(setCookies, 'virallens_session');
      const csrfCookie = extractCookieValue(setCookies, 'virallens_csrf');
      assert.ok(sessionCookie);
      assert.ok(csrfCookie);

      const cookieHeader = `virallens_session=${sessionCookie}; virallens_csrf=${csrfCookie}`;

      // Authenticated /me returns 200 with user
      const authMe = await fetch(`${server.baseUrl}/api/auth/me`, {
        headers: { cookie: cookieHeader },
      });
      assert.equal(authMe.status, 200);
      const meBody = authResponseSchema.parse(await authMe.json());
      assert.equal(meBody.user.email, 'grace@example.com');

      // Logout with valid CSRF token succeeds and invalidates session
      const logoutRes = await fetch(`${server.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          cookie: cookieHeader,
          'x-csrf-token': csrfCookie,
        },
      });
      assert.equal(logoutRes.status, 200);
      const logoutBody = logoutResponseSchema.parse(await logoutRes.json());
      assert.equal(logoutBody.success, true);

      // Reusing the invalidated session cookie returns 401
      const meAfterLogout = await fetch(`${server.baseUrl}/api/auth/me`, {
        headers: { cookie: cookieHeader },
      });
      assert.equal(meAfterLogout.status, 401);
    } finally {
      await server.close();
    }
  });

  it('sets secure cookie attributes and enforces CSRF and Origin checks', async () => {
    const server = await startTestServer({
      authConfig: {
        isProduction: true,
        cookieSecure: true,
        allowedOrigins: ['https://app.virallens.local'],
      },
    });

    try {
      // Disallowed Origin on POST /api/auth/signup is rejected with 403
      const badOriginRes = await fetch(`${server.baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
        },
        body: JSON.stringify({
          email: 'csrf@example.com',
          password: 'secure-password-123',
        }),
      });
      assert.equal(badOriginRes.status, 403);

      // Allowed Origin succeeds and emits Secure, HttpOnly, SameSite=Lax session cookie
      const signupRes = await fetch(`${server.baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://app.virallens.local',
        },
        body: JSON.stringify({
          email: 'csrf@example.com',
          password: 'secure-password-123',
        }),
      });
      assert.equal(signupRes.status, 201);

      const setCookies = getSetCookieHeaders(signupRes);
      const sessionSetCookie = setCookies.find((c) => c.startsWith('virallens_session='));
      const csrfSetCookie = setCookies.find((c) => c.startsWith('virallens_csrf='));
      assert.ok(sessionSetCookie);
      assert.ok(csrfSetCookie);

      assert.match(sessionSetCookie, /HttpOnly/i);
      assert.match(sessionSetCookie, /SameSite=Lax/i);
      assert.match(sessionSetCookie, /Secure/i);
      assert.match(sessionSetCookie, /Path=\//i);

      assert.doesNotMatch(csrfSetCookie, /HttpOnly/i);
      assert.match(csrfSetCookie, /SameSite=Lax/i);
      assert.match(csrfSetCookie, /Secure/i);

      const sessionCookie = extractCookieValue(setCookies, 'virallens_session');
      const csrfCookie = extractCookieValue(setCookies, 'virallens_csrf');
      assert.ok(sessionCookie);
      assert.ok(csrfCookie);

      // Missing X-CSRF-Token on POST /api/auth/logout fails with 403
      const missingCsrfRes = await fetch(`${server.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          cookie: `virallens_session=${sessionCookie}; virallens_csrf=${csrfCookie}`,
          origin: 'https://app.virallens.local',
        },
      });
      assert.equal(missingCsrfRes.status, 403);

      // Mismatched X-CSRF-Token fails with 403
      const wrongCsrfRes = await fetch(`${server.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          cookie: `virallens_session=${sessionCookie}; virallens_csrf=${csrfCookie}`,
          origin: 'https://app.virallens.local',
          'x-csrf-token': 'wrong-csrf-token',
        },
      });
      assert.equal(wrongCsrfRes.status, 403);
    } finally {
      await server.close();
    }
  });

  it('rate-limits repeated authentication attempts with 429', async () => {
    const server = await startTestServer({
      authConfig: {
        rateLimitWindowMs: 60_000,
        rateLimitMaxRequests: 3,
      },
    });

    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const res = await fetch(`${server.baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            email: 'ratelimit@example.com',
            password: 'wrong-password',
          }),
        });
        assert.equal(res.status, 401);
      }

      const limitedRes = await fetch(`${server.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'ratelimit@example.com',
          password: 'wrong-password',
        }),
      });
      assert.equal(limitedRes.status, 429);
      assert.ok(limitedRes.headers.get('retry-after'));
      const limitedBody = apiErrorResponseSchema.parse(await limitedRes.json());
      assert.equal(limitedBody.error.code, 'RATE_LIMITED');
    } finally {
      await server.close();
    }
  });

  it('ignores client-supplied user IDs and cannot impersonate another user', async () => {
    const server = await startTestServer();

    try {
      // Create victim user
      const victimRes = await fetch(`${server.baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'victim@example.com',
          password: 'victim-password-123',
        }),
      });
      assert.equal(victimRes.status, 201);
      const victimBody = authResponseSchema.parse(await victimRes.json());

      // Attacker attempts to supply victim's userId in signup body
      const attackerRes = await fetch(`${server.baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: victimBody.user.id,
          userId: victimBody.user.id,
          email: 'attacker@example.com',
          password: 'attacker-password-123',
        }),
      });
      assert.equal(attackerRes.status, 201);
      const attackerBody = authResponseSchema.parse(await attackerRes.json());
      assert.notEqual(attackerBody.user.id, victimBody.user.id);

      const attackerCookies = getSetCookieHeaders(attackerRes);
      const attackerSession = extractCookieValue(attackerCookies, 'virallens_session');
      assert.ok(attackerSession);

      // Attacker attempts to supply x-user-id header and userId query param to /me
      const meRes = await fetch(
        `${server.baseUrl}/api/auth/me?userId=${encodeURIComponent(victimBody.user.id)}`,
        {
          headers: {
            cookie: `virallens_session=${attackerSession}`,
            'x-user-id': victimBody.user.id,
          },
        },
      );
      assert.equal(meRes.status, 200);
      const meBody = authResponseSchema.parse(await meRes.json());
      assert.equal(meBody.user.id, attackerBody.user.id);
      assert.equal(meBody.user.email, 'attacker@example.com');
    } finally {
      await server.close();
    }
  });
});
