'use client';

import { ArrowRight, FileText, MessageSquare, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { AuthGuard } from '@/components/auth/auth-guard';
import { useAuth } from '@/components/auth/auth-provider';
import { WorkspaceHeader } from '@/components/layout/workspace-header';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from 'cn';

function DashboardContent() {
  const { user } = useAuth();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <WorkspaceHeader />

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 p-6">
        <section className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Welcome{user?.name ? `, ${user.name}` : ''}
          </h1>
          <p className="text-sm text-muted-foreground">
            Your private session is active. Upload PDFs, inspect version history, and start grounded
            chats.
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
            <CardContent className="flex flex-col gap-3 text-xs text-muted-foreground">
              <p>Upload PDFs, monitor processing status, and manage document version history.</p>
              <Link
                href="/documents"
                className={cn(buttonVariants({ variant: 'default', size: 'sm' }), 'w-fit')}
              >
                <span>Open document library</span>
                <ArrowRight aria-hidden="true" />
              </Link>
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
            <CardContent className="flex flex-col gap-3 text-xs text-muted-foreground">
              <p>
                Ask questions scoped to latest or exact document versions with verifiable citations.
              </p>
              <Link
                href="/chat"
                className={cn(buttonVariants({ variant: 'default', size: 'sm' }), 'w-fit')}
              >
                <span>Open grounded chat</span>
                <ArrowRight aria-hidden="true" />
              </Link>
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
