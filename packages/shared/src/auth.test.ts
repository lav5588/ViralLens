import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  authResponseSchema,
  loginRequestSchema,
  logoutResponseSchema,
  signupRequestSchema,
} from './index.js';

describe('auth schemas', () => {
  it('validates and normalizes valid signup payloads', () => {
    const result = signupRequestSchema.safeParse({
      name: '  Alice Example  ',
      email: '  Alice@Example.COM ',
      password: 'super-secure-password',
    });

    assert.equal(result.success, true);
    if (result.success) {
      assert.equal(result.data.name, 'Alice Example');
      assert.equal(result.data.email, 'alice@example.com');
      assert.equal(result.data.password, 'super-secure-password');
    }
  });

  it('allows signup without optional name', () => {
    const result = signupRequestSchema.safeParse({
      email: 'user@example.com',
      password: 'valid-password-123',
    });

    assert.equal(result.success, true);
  });

  it('rejects invalid signup email and short password', () => {
    const result = signupRequestSchema.safeParse({
      email: 'not-an-email',
      password: 'short',
    });

    assert.equal(result.success, false);
    if (!result.success) {
      const fields = result.error.issues.map((issue) => issue.path.join('.'));
      assert.ok(fields.includes('email'));
      assert.ok(fields.includes('password'));
    }
  });

  it('validates login payloads and rejects empty password', () => {
    const valid = loginRequestSchema.safeParse({
      email: 'USER@EXAMPLE.COM',
      password: 'p',
    });
    assert.equal(valid.success, true);
    if (valid.success) {
      assert.equal(valid.data.email, 'user@example.com');
    }

    const invalid = loginRequestSchema.safeParse({
      email: 'user@example.com',
      password: '',
    });
    assert.equal(invalid.success, false);
  });

  it('validates auth response and logout response shapes', () => {
    const now = '2026-12-12T07:45:00.000Z';
    const authRes = authResponseSchema.safeParse({
      user: {
        id: '11111111-1111-4111-8111-111111111111',
        name: null,
        email: 'user@example.com',
        createdAt: now,
        updatedAt: now,
      },
    });
    assert.equal(authRes.success, true);

    const logoutRes = logoutResponseSchema.safeParse({ success: true });
    assert.equal(logoutRes.success, true);
  });
});
