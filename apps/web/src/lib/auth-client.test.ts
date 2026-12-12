import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiClientError, getCurrentUser, login, logout, signup } from './auth-client';

const SAMPLE_USER = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Alex Rivera',
  email: 'alex@example.com',
  createdAt: '2026-12-12T00:00:00.000Z',
  updatedAt: '2026-12-12T00:00:00.000Z',
};

describe('auth-client', () => {
  it('signs up and returns validated user with credentials included', async () => {
    let capturedCredentials: RequestCredentials | undefined;
    let capturedUrl = '';

    const user = await signup(
      { name: 'Alex Rivera', email: 'alex@example.com', password: 'Password123!' },
      {
        baseUrl: 'http://api.test:4000/',
        fetchImpl: async (input, init) => {
          capturedUrl = String(input);
          capturedCredentials = init?.credentials;
          return new Response(JSON.stringify({ user: SAMPLE_USER }), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      },
    );

    assert.equal(capturedUrl, 'http://api.test:4000/api/auth/signup');
    assert.equal(capturedCredentials, 'include');
    assert.equal(user.email, 'alex@example.com');
  });

  it('sends X-CSRF-Token from virallens_csrf cookie on logout', async () => {
    let capturedHeaders: HeadersInit | undefined;

    const result = await logout({
      baseUrl: 'http://api.test:4000',
      cookieHeader: 'other=1; virallens_csrf=csrf-token-123',
      fetchImpl: async (_input, init) => {
        capturedHeaders = init?.headers;
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    assert.equal(result.success, true);
    assert.deepEqual(capturedHeaders, { 'X-CSRF-Token': 'csrf-token-123' });
  });

  it('returns null from getCurrentUser when API responds with 401', async () => {
    const user = await getCurrentUser({
      baseUrl: 'http://api.test:4000',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    assert.equal(user, null);
  });

  it('maps 401 and 429 API responses into understandable ApiClientError messages', async () => {
    await assert.rejects(
      () =>
        login(
          { email: 'alex@example.com', password: 'wrong-password' },
          {
            baseUrl: 'http://api.test:4000',
            fetchImpl: async () =>
              new Response(
                JSON.stringify({
                  error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' },
                }),
                { status: 401, headers: { 'Content-Type': 'application/json' } },
              ),
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof ApiClientError);
        assert.equal(err.code, 'UNAUTHORIZED');
        assert.equal(err.message, 'Invalid email or password');
        return true;
      },
    );

    await assert.rejects(
      () =>
        login(
          { email: 'alex@example.com', password: 'Password123!' },
          {
            baseUrl: 'http://api.test:4000',
            fetchImpl: async () =>
              new Response(
                JSON.stringify({
                  error: { code: 'RATE_LIMITED', message: 'Too many requests' },
                }),
                { status: 429, headers: { 'Content-Type': 'application/json' } },
              ),
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof ApiClientError);
        assert.equal(err.status, 429);
        assert.match(err.message, /too many attempts/i);
        return true;
      },
    );
  });
});
