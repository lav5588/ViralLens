import {
  ensureDomEnvironment,
  TestRouterProvider,
  type RecordedNavigation,
} from '@/test/dom-setup';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthGuard } from './auth-guard';
import { AuthProvider, useAuth } from './auth-provider';
import { LoginForm } from './login-form';
import { SignupForm } from './signup-form';

ensureDomEnvironment();

interface StoredUser {
  id: string;
  name: string | null;
  email: string;
  password: string;
  createdAt: string;
  updatedAt: string;
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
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

function ProtectedWorkspaceHarness() {
  const { user, logout } = useAuth();
  return (
    <div>
      <h1>Protected Workspace</h1>
      <p data-testid="workspace-user">{user?.email}</p>
      <button type="button" onClick={() => void logout()}>
        Sign out
      </button>
    </div>
  );
}

describe('Auth E2E flows', () => {
  const users = new Map<string, StoredUser>();
  const sessions = new Map<string, string>();
  let serverUrl = '';
  let closeServer: () => Promise<void>;
  let originalFetch: typeof fetch;
  let originalApiUrl: string | undefined;
  let cookieJar = new Map<string, { value: string; httpOnly: boolean }>();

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

      const cookies = parseCookieHeader(req.headers.cookie);

      if (req.url === '/api/auth/signup' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const email = String(body.email ?? '').toLowerCase();
        if (users.has(email)) {
          res.statusCode = 409;
          res.end(
            JSON.stringify({
              error: { code: 'CONFLICT', message: 'An account with this email already exists' },
            }),
          );
          return;
        }
        const now = new Date().toISOString();
        const user: StoredUser = {
          id: '11111111-1111-4111-8111-111111111111',
          name: typeof body.name === 'string' ? body.name : null,
          email,
          password: String(body.password ?? ''),
          createdAt: now,
          updatedAt: now,
        };
        users.set(email, user);
        const sessionToken = `sess-${users.size}`;
        const csrfToken = `csrf-${users.size}`;
        sessions.set(sessionToken, email);
        res.setHeader('Set-Cookie', [
          `virallens_session=${sessionToken}; Path=/; HttpOnly; SameSite=Lax`,
          `virallens_csrf=${csrfToken}; Path=/; SameSite=Lax`,
        ]);
        res.statusCode = 201;
        res.end(
          JSON.stringify({
            user: {
              id: user.id,
              name: user.name,
              email: user.email,
              createdAt: user.createdAt,
              updatedAt: user.updatedAt,
            },
          }),
        );
        return;
      }

      if (req.url === '/api/auth/login' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const email = String(body.email ?? '').toLowerCase();
        const existing = users.get(email);
        if (!existing || existing.password !== String(body.password ?? '')) {
          res.statusCode = 401;
          res.end(
            JSON.stringify({
              error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' },
            }),
          );
          return;
        }
        const sessionToken = `sess-login-${Date.now()}`;
        const csrfToken = `csrf-login-${Date.now()}`;
        sessions.set(sessionToken, email);
        res.setHeader('Set-Cookie', [
          `virallens_session=${sessionToken}; Path=/; HttpOnly; SameSite=Lax`,
          `virallens_csrf=${csrfToken}; Path=/; SameSite=Lax`,
        ]);
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            user: {
              id: existing.id,
              name: existing.name,
              email: existing.email,
              createdAt: existing.createdAt,
              updatedAt: existing.updatedAt,
            },
          }),
        );
        return;
      }

      if (req.url === '/api/auth/me' && req.method === 'GET') {
        const email = cookies.virallens_session
          ? sessions.get(cookies.virallens_session)
          : undefined;
        const existing = email ? users.get(email) : undefined;
        if (!existing) {
          res.statusCode = 401;
          res.end(
            JSON.stringify({
              error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
            }),
          );
          return;
        }
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            user: {
              id: existing.id,
              name: existing.name,
              email: existing.email,
              createdAt: existing.createdAt,
              updatedAt: existing.updatedAt,
            },
          }),
        );
        return;
      }

      if (req.url === '/api/auth/logout' && req.method === 'POST') {
        const sessionToken = cookies.virallens_session;
        const csrfCookie = cookies.virallens_csrf;
        const csrfHeader = req.headers['x-csrf-token'];
        if (!sessionToken || !sessions.has(sessionToken)) {
          res.statusCode = 401;
          res.end(
            JSON.stringify({
              error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
            }),
          );
          return;
        }
        if (!csrfCookie || csrfCookie !== csrfHeader) {
          res.statusCode = 403;
          res.end(
            JSON.stringify({
              error: { code: 'FORBIDDEN', message: 'Invalid or missing CSRF token' },
            }),
          );
          return;
        }
        sessions.delete(sessionToken);
        res.setHeader('Set-Cookie', [
          'virallens_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
          'virallens_csrf=; Path=/; Max-Age=0; SameSite=Lax',
        ]);
        res.statusCode = 200;
        res.end(JSON.stringify({ success: true }));
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    serverUrl = `http://127.0.0.1:${String(addr.port)}`;
    closeServer = () => new Promise<void>((resolve) => server.close(() => resolve()));

    originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
    process.env.NEXT_PUBLIC_API_URL = serverUrl;
    originalFetch = globalThis.fetch;

    // Cookie-jar fetch wrapper simulating browser cookie storage for HttpOnly + JS-readable cookies.
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      if (cookieJar.size > 0) {
        const cookiePairs = Array.from(cookieJar.entries()).map(([k, v]) => `${k}=${v.value}`);
        headers.set('Cookie', cookiePairs.join('; '));
      }

      const response = await originalFetch(input, { ...init, headers });
      const setCookies = response.headers.getSetCookie?.() ?? [];
      for (const rawCookie of setCookies) {
        const parts = rawCookie.split(';').map((p) => p.trim());
        const [nameVal, ...attrs] = parts;
        const eqIdx = nameVal.indexOf('=');
        if (eqIdx <= 0) continue;
        const name = nameVal.slice(0, eqIdx);
        const value = nameVal.slice(eqIdx + 1);
        const isDeleted = attrs.some((a) => a.toLowerCase() === 'max-age=0') || value === '';
        const httpOnly = attrs.some((a) => a.toLowerCase() === 'httponly');

        if (isDeleted) {
          cookieJar.delete(name);
          if (!httpOnly) {
            document.cookie = `${name}=; Max-Age=0; path=/`;
          }
        } else {
          cookieJar.set(name, { value, httpOnly });
          if (!httpOnly) {
            document.cookie = `${name}=${value}; path=/`;
          }
        }
      }

      return response;
    };
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    if (originalApiUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_URL;
    } else {
      process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
    }
    await closeServer();
  });

  beforeEach(() => {
    users.clear();
    sessions.clear();
    cookieJar = new Map();
    document.cookie = 'virallens_csrf=; Max-Age=0; path=/';
  });

  afterEach(() => {
    cleanup();
  });

  it('redirects unauthenticated users away from protected routes', async () => {
    const recorded: RecordedNavigation = { pushed: [], replaced: [] };

    render(
      <TestRouterProvider pathname="/dashboard" recorded={recorded}>
        <AuthProvider>
          <AuthGuard>
            <ProtectedWorkspaceHarness />
          </AuthGuard>
        </AuthProvider>
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.deepEqual(recorded.replaced, ['/login?next=%2Fdashboard']);
    });
    assert.equal(screen.queryByText('Protected Workspace'), null);
  });

  it('completes E2E signup -> protected route -> refresh -> logout -> login', async () => {
    const user = userEvent.setup();
    const signupNav: RecordedNavigation = { pushed: [], replaced: [] };

    // 1. Signup
    const signupView = render(
      <TestRouterProvider pathname="/signup" recorded={signupNav}>
        <AuthProvider>
          <SignupForm />
        </AuthProvider>
      </TestRouterProvider>,
    );

    await user.type(screen.getByLabelText(/^name/i), 'Alex Rivera');
    await user.type(screen.getByLabelText(/email/i), 'alex@example.com');
    await user.type(screen.getByLabelText(/password/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      assert.deepEqual(signupNav.replaced, ['/dashboard']);
    });
    assert.ok(cookieJar.has('virallens_session'));
    assert.ok(cookieJar.has('virallens_csrf'));
    signupView.unmount();

    // 2. Protected route after simulated page refresh (AuthProvider initializes via /api/auth/me)
    const dashboardNav: RecordedNavigation = { pushed: [], replaced: [] };
    const dashboardView = render(
      <TestRouterProvider pathname="/dashboard" recorded={dashboardNav}>
        <AuthProvider>
          <AuthGuard>
            <ProtectedWorkspaceHarness />
          </AuthGuard>
        </AuthProvider>
      </TestRouterProvider>,
    );

    await waitFor(() => {
      assert.ok(screen.getByText('Protected Workspace'));
      assert.equal(screen.getByTestId('workspace-user').textContent, 'alex@example.com');
    });

    // 3. Logout (must send X-CSRF-Token and clear session)
    await user.click(screen.getByRole('button', { name: /sign out/i }));

    await waitFor(() => {
      assert.deepEqual(dashboardNav.replaced, ['/login?next=%2Fdashboard']);
    });
    assert.equal(cookieJar.has('virallens_session'), false);
    dashboardView.unmount();

    // 4. Login again with created credentials
    const loginNav: RecordedNavigation = { pushed: [], replaced: [] };
    render(
      <TestRouterProvider pathname="/login" recorded={loginNav}>
        <AuthProvider>
          <LoginForm />
        </AuthProvider>
      </TestRouterProvider>,
    );

    await user.type(screen.getByLabelText(/email/i), 'alex@example.com');
    await user.type(screen.getByLabelText(/password/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      assert.deepEqual(loginNav.replaced, ['/dashboard']);
    });
    assert.ok(cookieJar.has('virallens_session'));
  });
});
