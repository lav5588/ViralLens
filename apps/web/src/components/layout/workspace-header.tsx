'use client';

import { LogOut, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import * as React from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { ViralLensLogo } from '@/components/layout/virallens-logo';
import { ThemeSelector } from '@/components/theme/theme-selector';
import { cn } from 'cn';

function getUserInitials(name?: string | null, email?: string | null): string {
  const trimmedName = name?.trim();
  if (trimmedName) {
    const parts = trimmedName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0]![0]!}${parts[parts.length - 1]![0]!}`.toUpperCase();
    }
    return trimmedName.slice(0, 2).toUpperCase();
  }
  const emailPrefix = email?.split('@')[0]?.trim();
  if (emailPrefix) {
    return emailPrefix.slice(0, 2).toUpperCase();
  }
  return 'U';
}

export function WorkspaceHeader() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [isLoggingOut, setIsLoggingOut] = React.useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = React.useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = React.useState(false);
  const userMenuRef = React.useRef<HTMLDivElement | null>(null);
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const initials = getUserInitials(user?.name, user?.email);

  function clearCloseTimer() {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function handleMouseEnter() {
    clearCloseTimer();
    setIsUserMenuOpen(true);
  }

  function handleMouseLeave() {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setIsUserMenuOpen(false);
    }, 120);
  }

  React.useEffect(() => {
    return () => {
      clearCloseTimer();
    };
  }, []);

  React.useEffect(() => {
    if (!isUserMenuOpen) {
      return;
    }
    function handlePointerDown(event: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsUserMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isUserMenuOpen]);

  React.useEffect(() => {
    if (!isMobileNavOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsMobileNavOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobileNavOpen]);

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await logout();
      setIsUserMenuOpen(false);
      router.replace('/login');
    } finally {
      setIsLoggingOut(false);
    }
  }

  return (
    <>
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={() => setIsMobileNavOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={isMobileNavOpen}
              data-testid="mobile-header-menu-button"
              className={cn(
                'inline-flex size-8 items-center justify-center rounded-md border bg-background text-foreground transition-colors outline-none md:hidden',
                'hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
              )}
            >
              <Menu className="size-4" aria-hidden="true" />
            </button>
            <Link
              href="/"
              aria-label="ViralLens home"
              className="inline-flex items-center rounded-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <ViralLensLogo />
            </Link>
            <nav className="hidden items-center gap-2 md:flex" aria-label="Workspace navigation">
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

          <div className="flex items-center gap-3">
            <ThemeSelector />

            <div
              ref={userMenuRef}
              className="relative"
              onMouseEnter={handleMouseEnter}
              onMouseLeave={handleMouseLeave}
            >
              <button
                type="button"
                aria-label="Account menu"
                aria-haspopup="menu"
                aria-expanded={isUserMenuOpen}
                data-testid="user-avatar-trigger"
                onClick={() => setIsUserMenuOpen((prev) => !prev)}
                className={cn(
                  'flex size-8 items-center justify-center rounded-full border border-primary/25 bg-primary/10 text-xs font-semibold text-primary transition-colors outline-none',
                  'hover:bg-primary/15 focus-visible:ring-3 focus-visible:ring-ring/50',
                )}
              >
                {initials}
              </button>

              {isUserMenuOpen ? (
                <div
                  role="menu"
                  aria-label="Account options"
                  data-testid="user-account-menu"
                  className="absolute top-full right-0 z-50 mt-1.5 w-60 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
                >
                  <div className="border-b px-2.5 py-2" data-testid="user-identity">
                    {user?.name ? (
                      <p className="truncate text-xs font-semibold text-foreground">{user.name}</p>
                    ) : null}
                    {user?.email ? (
                      <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>
                    ) : null}
                  </div>

                  <div className="pt-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleLogout()}
                      disabled={isLoggingOut}
                      aria-busy={isLoggingOut}
                      data-testid="menu-sign-out"
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-destructive transition-colors outline-none',
                        'hover:bg-destructive/10 focus-visible:bg-destructive/10',
                        'disabled:pointer-events-none disabled:opacity-50',
                      )}
                    >
                      <LogOut className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{isLoggingOut ? 'Signing out...' : 'Sign out'}</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {isMobileNavOpen ? (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setIsMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside
            aria-label="Mobile navigation"
            data-testid="mobile-header-sidebar"
            className="fixed inset-y-0 left-0 z-50 flex w-64 max-w-[80vw] flex-col border-r bg-card p-4 text-card-foreground shadow-xl"
          >
            <div className="flex items-center justify-between border-b pb-3">
              <Link
                href="/"
                aria-label="ViralLens home"
                onClick={() => setIsMobileNavOpen(false)}
                className="inline-flex items-center rounded-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <ViralLensLogo />
              </Link>
              <button
                type="button"
                onClick={() => setIsMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <nav className="mt-4 flex flex-col gap-1" aria-label="Mobile workspace navigation">
              <Link
                href="/dashboard"
                onClick={() => setIsMobileNavOpen(false)}
                className={cn(
                  'rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  pathname === '/dashboard'
                    ? 'bg-secondary text-secondary-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
              >
                Overview
              </Link>
              <Link
                href="/documents"
                onClick={() => setIsMobileNavOpen(false)}
                className={cn(
                  'rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  pathname?.startsWith('/documents')
                    ? 'bg-secondary text-secondary-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
              >
                Documents
              </Link>
              <Link
                href="/chat"
                onClick={() => setIsMobileNavOpen(false)}
                className={cn(
                  'rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  pathname?.startsWith('/chat')
                    ? 'bg-secondary text-secondary-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
              >
                Chat
              </Link>
            </nav>
          </aside>
        </div>
      ) : null}
    </>
  );
}
