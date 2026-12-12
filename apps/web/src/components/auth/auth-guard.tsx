'use client';

import { Loader2 } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import * as React from 'react';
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
        className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground"
        role="status"
        aria-live="polite"
      >
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          <span>Checking your session...</span>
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
        <p className="text-sm text-muted-foreground">Redirecting to sign in...</p>
      </main>
    );
  }

  return <>{children}</>;
}
