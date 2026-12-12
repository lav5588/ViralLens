import {
  ensureDomEnvironment,
  TestRouterProvider,
  type RecordedNavigation,
} from '@/test/dom-setup';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@/lib/auth-client';
import { AuthProvider } from './auth-provider';
import { LoginForm } from './login-form';
import { SignupForm } from './signup-form';

ensureDomEnvironment();

const SAMPLE_USER = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Alex Rivera',
  email: 'alex@example.com',
  createdAt: '2026-12-12T00:00:00.000Z',
  updatedAt: '2026-12-12T00:00:00.000Z',
};

describe('LoginForm and SignupForm component tests', () => {
  let recorded: RecordedNavigation;

  beforeEach(() => {
    recorded = { pushed: [], replaced: [] };
  });

  afterEach(() => {
    cleanup();
  });

  it('shows client validation errors on LoginForm without calling API', async () => {
    const user = userEvent.setup();
    let apiCalled = false;

    render(
      <TestRouterProvider pathname="/login" recorded={recorded}>
        <AuthProvider skipInitialFetch>
          <LoginForm
            loginFn={async () => {
              apiCalled = true;
              return SAMPLE_USER;
            }}
          />
        </AuthProvider>
      </TestRouterProvider>,
    );

    await user.type(screen.getByLabelText(/email/i), 'invalid-email');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    assert.equal(apiCalled, false);
    const emailInput = screen.getByLabelText(/email/i);
    assert.equal(emailInput.getAttribute('aria-invalid'), 'true');
    assert.ok(screen.getByText(/must be a valid email address/i));
    assert.ok(screen.getByText(/password is required/i));
  });

  it('shows loading state and API error state on LoginForm', async () => {
    const user = userEvent.setup();
    let rejectLogin: ((reason?: unknown) => void) | undefined;

    render(
      <TestRouterProvider pathname="/login" recorded={recorded}>
        <AuthProvider skipInitialFetch>
          <LoginForm
            loginFn={() =>
              new Promise((_, reject) => {
                rejectLogin = reject;
              })
            }
          />
        </AuthProvider>
      </TestRouterProvider>,
    );

    await user.type(screen.getByLabelText(/email/i), 'alex@example.com');
    await user.type(screen.getByLabelText(/password/i), 'wrong-password');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    const submitButton = screen.getByRole('button', { name: /signing in/i });
    assert.equal(submitButton.hasAttribute('disabled'), true);
    assert.equal(submitButton.getAttribute('aria-busy'), 'true');

    rejectLogin?.(
      new ApiClientError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Invalid email or password',
      }),
    );

    await waitFor(() => {
      assert.ok(screen.getByRole('alert'));
      assert.ok(screen.getByText('Invalid email or password'));
    });
  });

  it('shows validation and duplicate-email API error states on SignupForm', async () => {
    const user = userEvent.setup();

    render(
      <TestRouterProvider pathname="/signup" recorded={recorded}>
        <AuthProvider skipInitialFetch>
          <SignupForm
            signupFn={async () => {
              throw new ApiClientError({
                status: 409,
                code: 'CONFLICT',
                message: 'An account with this email already exists',
              });
            }}
          />
        </AuthProvider>
      </TestRouterProvider>,
    );

    await user.type(screen.getByLabelText(/email/i), 'alex@example.com');
    await user.type(screen.getByLabelText(/password/i), 'short');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    assert.ok(screen.getByText(/password must be at least 8 characters/i));

    await user.clear(screen.getByLabelText(/password/i));
    await user.type(screen.getByLabelText(/password/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      assert.ok(screen.getByText('An account with this email already exists'));
    });
  });

  it('supports keyboard navigation, Enter submission, and visible focus styles', async () => {
    const user = userEvent.setup();
    let submittedEmail = '';

    render(
      <TestRouterProvider pathname="/login" recorded={recorded}>
        <AuthProvider skipInitialFetch>
          <LoginForm
            loginFn={async (payload) => {
              submittedEmail = payload.email;
              return SAMPLE_USER;
            }}
          />
        </AuthProvider>
      </TestRouterProvider>,
    );

    const emailInput = screen.getByLabelText(/email/i);
    const passwordInput = screen.getByLabelText(/password/i);
    const submitButton = screen.getByRole('button', { name: /sign in/i });
    const signupLink = screen.getByRole('link', { name: /create one/i });

    assert.match(emailInput.className, /focus-visible:ring-3/);
    assert.match(passwordInput.className, /focus-visible:ring-3/);
    assert.match(submitButton.className, /focus-visible:ring-3/);
    assert.match(signupLink.className, /focus-visible:ring-3/);

    await user.tab();
    assert.equal(document.activeElement, emailInput);
    await user.keyboard('Alex@Example.com');

    await user.tab();
    assert.equal(document.activeElement, passwordInput);
    await user.keyboard('Password123!');

    await user.tab();
    assert.equal(document.activeElement, submitButton);

    await user.tab();
    assert.equal(document.activeElement, signupLink);

    passwordInput.focus();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      assert.equal(submittedEmail, 'alex@example.com');
      assert.deepEqual(recorded.replaced, ['/dashboard']);
    });
  });
});
