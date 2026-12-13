'use client';

import { usePathname, useRouter } from 'next/navigation';
import * as React from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from './auth-provider';

export interface AuthGuardProps {
  children: React.ReactNode;
  loginPath?: string;
}

/**
 * UX-only route guard that redirects unauthenticated users to the login page.
 * API authorization remains authoritative on all backend requests.
 */
export function AuthGuard({ children, loginPath = '/login' }: AuthGuardProps) {
  const { status, user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  React.useEffect(() => {
    if (status === 'unauthenticated') {
      const target = pathname ? `${loginPath}?next=${encodeURIComponent(pathname)}` : loginPath;
      router.replace(target);
    }
  }, [loginPath, pathname, router, status]);

  if (status === 'loading') {
    return (
      <main
        className="flex min-h-screen flex-col bg-background text-foreground"
        role="status"
        aria-live="polite"
      >
        <span className="sr-only">Checking your session...</span>
        <div className="border-b">
          <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
            <div className="flex items-center gap-4">
              <Skeleton className="h-5 w-20" />
              <Skeleton className="hidden h-5 w-44 md:block" />
            </div>
            <div className="flex items-center gap-3">
              <Skeleton className="h-8 w-20 rounded-lg" />
              <Skeleton className="size-8 rounded-full" />
            </div>
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-6">
          <div className="space-y-2">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-36 w-full rounded-xl" />
            <Skeleton className="h-36 w-full rounded-xl" />
          </div>
        </div>
      </main>
    );
  }

  if (status === 'unauthenticated' || !user) {
    return (
      <main
        className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground"
        role="status"
        aria-live="polite"
      >
        <span className="sr-only">Redirecting to sign in...</span>
        <div className="w-full max-w-sm space-y-3 rounded-xl border bg-card p-6">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
      </main>
    );
  }

  return <>{children}</>;
}
