'use client';

import Link from 'next/link';
import { useAuth } from '@/components/auth/auth-provider';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from 'cn';

export default function Home() {
  const { status, user, logout } = useAuth();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-8 text-foreground">
      <div className="mx-auto flex max-w-xl flex-col items-center gap-6 text-center">
        <span className="rounded-full border px-3 py-1 text-xs font-medium text-muted-foreground">
          ViralLens
        </span>
        <h1 className="text-4xl font-semibold tracking-tight">Chat with your documents</h1>
        <p className="text-base text-muted-foreground">
          Private, version-aware document chat with grounded answers and verifiable citations.
        </p>

        {status === 'loading' ? (
          <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
            Checking session...
          </p>
        ) : status === 'authenticated' && user ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link href="/dashboard" className={cn(buttonVariants({ variant: 'default' }))}>
              Open Workspace
            </Link>
            <Button type="button" variant="outline" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link href="/login" className={cn(buttonVariants({ variant: 'default' }))}>
              Sign in
            </Link>
            <Link href="/signup" className={cn(buttonVariants({ variant: 'outline' }))}>
              Create account
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
