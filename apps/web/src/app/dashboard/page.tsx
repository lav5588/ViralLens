'use client';

import { FileText, LogOut, MessageSquare, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { AuthGuard } from '@/components/auth/auth-guard';
import { useAuth } from '@/components/auth/auth-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

function DashboardContent() {
  const { user, logout } = useAuth();
  const router = useRouter();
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
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="text-sm font-semibold tracking-tight focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              ViralLens
            </Link>
            <span className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">
              Workspace
            </span>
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

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-6">
        <section className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Welcome{user?.name ? `, ${user.name}` : ''}
          </h1>
          <p className="text-sm text-muted-foreground">
            Your private session is active. Upload PDFs and chat with grounded citations as
            workspace features come online.
          </p>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
                <span>Authenticated session</span>
              </CardTitle>
              <CardDescription>Signed in as {user?.email}</CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              Session cookies are HttpOnly and protected by CSRF verification on state-changing
              requests.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="size-4 text-primary" aria-hidden="true" />
                <span>Document library</span>
              </CardTitle>
              <CardDescription>Version-aware PDF storage</CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              Document upload and version management will appear here in the next milestone.
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <MessageSquare className="size-4 text-primary" aria-hidden="true" />
                <span>Grounded chat</span>
              </CardTitle>
              <CardDescription>Evidence-backed Q&amp;A</CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              Ask questions scoped to latest or exact document versions with verifiable citations.
            </CardContent>
          </Card>
        </section>
      </main>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <AuthGuard>
      <DashboardContent />
    </AuthGuard>
  );
}
