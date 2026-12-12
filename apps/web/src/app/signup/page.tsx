'use client';

import Link from 'next/link';
import * as React from 'react';
import { AuthRedirectContainer } from '@/components/auth/auth-redirect-container';
import { SignupForm } from '@/components/auth/signup-form';

function SignupPageContent() {
  return (
    <AuthRedirectContainer>
      {(redirectTo) => <SignupForm redirectTo={redirectTo} />}
    </AuthRedirectContainer>
  );
}

export default function SignupPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-foreground">
      <div className="mb-6">
        <Link
          href="/"
          className="rounded-full border px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          ViralLens
        </Link>
      </div>
      <React.Suspense fallback={<SignupForm />}>
        <SignupPageContent />
      </React.Suspense>
    </main>
  );
}
