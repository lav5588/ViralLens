'use client';

import { LogOut } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import * as React from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { Button } from '@/components/ui/button';
import { cn } from 'cn';

export function WorkspaceHeader() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [isLoggingOut, setIsLoggingOut] = React.useState(false);

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await logout();
      router.replace('/login');
    } finally {
      setIsLoggingOut(false);
    }
  }

  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
        <div className="flex items-center gap-4">
          <Link
            href="/dashboard"
            className="text-sm font-semibold tracking-tight focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            ViralLens
          </Link>
          <nav className="flex items-center gap-2" aria-label="Workspace navigation">
            <Link
              href="/dashboard"
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                pathname === '/dashboard'
                  ? 'bg-secondary text-secondary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Overview
            </Link>
            <Link
              href="/documents"
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                pathname?.startsWith('/documents')
                  ? 'bg-secondary text-secondary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Documents
            </Link>
            <Link
              href="/chat"
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                pathname?.startsWith('/chat')
                  ? 'bg-secondary text-secondary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Chat
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm text-muted-foreground" data-testid="user-identity">
            {user?.name ? `${user.name} (${user.email})` : user?.email}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleLogout}
            disabled={isLoggingOut}
            aria-busy={isLoggingOut}
          >
            <LogOut aria-hidden="true" />
            <span>{isLoggingOut ? 'Signing out...' : 'Sign out'}</span>
          </Button>
        </div>
      </div>
    </header>
  );
}
