import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractFieldErrorsFromApiDetails,
  sanitizeRedirectPath,
  validateLoginInput,
  validateSignupInput,
  type SignupField,
} from './auth-validation';

describe('auth-validation', () => {
  it('validates signup input and omits blank optional name', () => {
    const result = validateSignupInput({
      name: '   ',
      email: '  USER@Example.com ',
      password: 'Password123!',
    });

    assert.equal(result.success, true);
    if (result.success) {
      assert.equal(result.data.name, undefined);
      assert.equal(result.data.email, 'user@example.com');
      assert.equal(result.data.password, 'Password123!');
    }
  });

  it('returns field errors for invalid signup email and short password', () => {
    const result = validateSignupInput({
      name: 'Alex',
      email: 'not-an-email',
      password: 'short',
    });

    assert.equal(result.success, false);
    if (!result.success) {
      assert.match(result.fieldErrors.email ?? '', /valid email/i);
      assert.match(result.fieldErrors.password ?? '', /at least 8/i);
    }
  });

  it('validates login input and rejects empty password', () => {
    const invalid = validateLoginInput({
      email: 'user@example.com',
      password: '',
    });
    assert.equal(invalid.success, false);
    if (!invalid.success) {
      assert.match(invalid.fieldErrors.password ?? '', /required/i);
    }

    const valid = validateLoginInput({
      email: 'USER@Example.com',
      password: 'secret',
    });
    assert.equal(valid.success, true);
    if (valid.success) {
      assert.equal(valid.data.email, 'user@example.com');
    }
  });

  it('extracts field errors from standardized API validation details', () => {
    const errors = extractFieldErrorsFromApiDetails<SignupField>(
      [
        { field: 'email', code: 'invalid_string', message: 'Invalid email' },
        { field: 'unknown', code: 'custom', message: 'Ignored' },
      ],
      new Set<SignupField>(['name', 'email', 'password']),
    );

    assert.deepEqual(errors, { email: 'Invalid email' });
  });

  it('sanitizes redirect paths to prevent open redirects', () => {
    assert.equal(sanitizeRedirectPath('/dashboard'), '/dashboard');
    assert.equal(
      sanitizeRedirectPath('/documents/123?tab=versions'),
      '/documents/123?tab=versions',
    );
    assert.equal(sanitizeRedirectPath('https://evil.example/steal'), '/dashboard');
    assert.equal(sanitizeRedirectPath('//evil.example/steal'), '/dashboard');
    assert.equal(sanitizeRedirectPath('/\\evil.example'), '/dashboard');
    assert.equal(sanitizeRedirectPath(null), '/dashboard');
  });
});
