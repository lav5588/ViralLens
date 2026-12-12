'use client';

import { MIN_PASSWORD_LENGTH, type AuthUser, type SignupRequest } from '@virallens/shared';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiClientError, signup as apiSignup } from '@/lib/auth-client';
import {
  extractFieldErrorsFromApiDetails,
  sanitizeRedirectPath,
  validateSignupInput,
  type SignupField,
} from '@/lib/auth-validation';
import { useAuth } from './auth-provider';

const SIGNUP_FIELDS = new Set<SignupField>(['name', 'email', 'password']);

export interface SignupFormProps {
  redirectTo?: string | null;
  signupFn?: (payload: SignupRequest) => Promise<AuthUser>;
  onSuccess?: (user: AuthUser) => void;
}

export function SignupForm({ redirectTo, signupFn = apiSignup, onSuccess }: SignupFormProps) {
  const router = useRouter();
  const { setAuthenticatedUser } = useAuth();
  const nameId = React.useId();
  const emailId = React.useId();
  const passwordId = React.useId();
  const nameErrorId = React.useId();
  const emailErrorId = React.useId();
  const passwordErrorId = React.useId();
  const passwordHintId = React.useId();

  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [fieldErrors, setFieldErrors] = React.useState<Partial<Record<SignupField, string>>>({});
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const destination = sanitizeRedirectPath(redirectTo, '/dashboard');

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError(null);
    setSuccessMessage(null);

    const validation = validateSignupInput({ name, email, password });
    if (!validation.success) {
      setFieldErrors(validation.fieldErrors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      const user = await signupFn(validation.data);
      setAuthenticatedUser(user);
      setSuccessMessage('Account created. Redirecting to your workspace...');
      onSuccess?.(user);
      router.replace(destination);
    } catch (error) {
      if (error instanceof ApiClientError) {
        if (error.code === 'VALIDATION_ERROR') {
          const apiFieldErrors = extractFieldErrorsFromApiDetails(error.details, SIGNUP_FIELDS);
          if (Object.keys(apiFieldErrors).length > 0) {
            setFieldErrors(apiFieldErrors);
          }
        }
        setServerError(error.message);
      } else {
        setServerError('Unable to create your account right now. Please try again.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Create your ViralLens account</CardTitle>
        <CardDescription>
          Sign up to upload documents and ask grounded questions with verifiable citations.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {serverError ? (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{serverError}</AlertDescription>
            </Alert>
          ) : null}

          {successMessage ? (
            <Alert variant="success">
              <CheckCircle2 aria-hidden="true" />
              <AlertDescription>{successMessage}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={nameId}>
              Name <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id={nameId}
              name="name"
              type="text"
              autoComplete="name"
              placeholder="Alex Rivera"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (fieldErrors.name) {
                  setFieldErrors((prev) => ({ ...prev, name: undefined }));
                }
              }}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? nameErrorId : undefined}
              disabled={isSubmitting}
            />
            {fieldErrors.name ? (
              <p id={nameErrorId} role="alert" className="text-xs text-destructive">
                {fieldErrors.name}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={emailId}>Email</Label>
            <Input
              id={emailId}
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (fieldErrors.email) {
                  setFieldErrors((prev) => ({ ...prev, email: undefined }));
                }
              }}
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? emailErrorId : undefined}
              disabled={isSubmitting}
              required
            />
            {fieldErrors.email ? (
              <p id={emailErrorId} role="alert" className="text-xs text-destructive">
                {fieldErrors.email}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={passwordId}>Password</Label>
            <Input
              id={passwordId}
              name="password"
              type="password"
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (fieldErrors.password) {
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }
              }}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={
                fieldErrors.password ? `${passwordHintId} ${passwordErrorId}` : passwordHintId
              }
              disabled={isSubmitting}
              required
            />
            <p id={passwordHintId} className="text-xs text-muted-foreground">
              Must be at least {MIN_PASSWORD_LENGTH} characters.
            </p>
            {fieldErrors.password ? (
              <p id={passwordErrorId} role="alert" className="text-xs text-destructive">
                {fieldErrors.password}
              </p>
            ) : null}
          </div>

          <Button
            type="submit"
            className="mt-2 w-full"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="animate-spin" aria-hidden="true" />
                <span>Creating account...</span>
              </>
            ) : (
              'Create account'
            )}
          </Button>
        </form>
      </CardContent>

      <CardFooter className="justify-center border-t pt-4">
        <p className="text-sm text-muted-foreground">
          Already have an account?{' '}
          <Link
            href="/login"
            className="font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Sign in
          </Link>
        </p>
      </CardFooter>
    </Card>
  );
}
