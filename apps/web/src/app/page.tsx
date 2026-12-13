'use client';

import {
  ArrowRight,
  CheckCircle2,
  FileSearch,
  History,
  Layers,
  Lock,
  MessageSquareText,
  Sparkles,
  Upload,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useAuth } from '@/components/auth/auth-provider';
import { ViralLensLogo } from '@/components/layout/virallens-logo';
import { ThemeSelector } from '@/components/theme/theme-selector';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from 'cn';

export default function Home() {
  const { status, user, logout } = useAuth();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link
            href="/"
            aria-label="ViralLens home"
            className="inline-flex items-center rounded-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ViralLensLogo size="md" />
          </Link>

          <div className="flex items-center gap-2.5 sm:gap-3">
            <ThemeSelector />

            {status === 'loading' ? (
              <div className="flex items-center gap-2" role="status" aria-live="polite">
                <span className="sr-only">Checking session...</span>
                <Skeleton className="h-8 w-24 rounded-lg" />
              </div>
            ) : status === 'authenticated' && user ? (
              <div className="flex items-center gap-2">
                <Link
                  href="/dashboard"
                  className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
                >
                  <span>Open Workspace</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
                <Button type="button" variant="outline" size="sm" onClick={() => void logout()}>
                  Sign out
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  href="/login"
                  className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
                >
                  Sign in
                </Link>
                <Link
                  href="/signup"
                  className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
                >
                  Get started
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden border-b">
          <div
            className="pointer-events-none absolute inset-x-0 -top-24 h-80 bg-[radial-gradient(ellipse_at_top,rgba(0,56,255,0.14),transparent_70%)]"
            aria-hidden="true"
          />
          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-12 lg:gap-12">
            <div className="space-y-6 lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/8 px-3 py-1 text-xs font-medium text-primary">
                <Sparkles className="size-3.5" aria-hidden="true" />
                <span>Version-Aware Document Intelligence</span>
              </div>

              <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl sm:leading-[1.1]">
                Ask your PDFs anything. Verify every word.
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                Upload private PDFs, track every revision from v1 to v2, and chat across single or
                multiple documents with grounded answers and clickable page-level citations.
              </p>

              {status === 'loading' ? (
                <div className="flex flex-wrap items-center gap-3" role="status" aria-live="polite">
                  <span className="sr-only">Checking session...</span>
                  <Skeleton className="h-10 w-36 rounded-lg" />
                  <Skeleton className="h-10 w-28 rounded-lg" />
                </div>
              ) : status === 'authenticated' && user ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href="/dashboard"
                    className={cn(buttonVariants({ variant: 'default', size: 'lg' }))}
                  >
                    <span>Open Workspace</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                  <Link
                    href="/chat"
                    className={cn(buttonVariants({ variant: 'outline', size: 'lg' }))}
                  >
                    <span>Start a Chat</span>
                  </Link>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href="/signup"
                    className={cn(buttonVariants({ variant: 'default', size: 'lg' }))}
                  >
                    <span>Create account</span>
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                  <Link
                    href="/login"
                    className={cn(buttonVariants({ variant: 'outline', size: 'lg' }))}
                  >
                    <span>Sign in</span>
                  </Link>
                </div>
              )}

              <ul className="grid gap-2.5 pt-2 text-sm text-muted-foreground sm:grid-cols-3">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span>Page-level citations</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span>Full version history</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span>Private per-user scope</span>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-2xl border bg-card/80 p-3 shadow-sm sm:p-4">
                <Image
                  src="/images/hero-doc-lens.svg"
                  alt="ViralLens scanning a versioned PDF and returning grounded citations"
                  width={560}
                  height={420}
                  priority
                  className="h-auto w-full rounded-xl"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Feature Highlights */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <div className="mx-auto max-w-2xl space-y-2 text-center">
            <p className="text-xs font-semibold tracking-wider text-primary uppercase">
              Built for accuracy
            </p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Everything you need to trust document answers
            </h2>
            <p className="text-sm text-muted-foreground sm:text-base">
              No guesswork or hallucinated references — every claim links straight back to the exact
              document version and page.
            </p>
          </div>

          <div className="mt-10 grid gap-6 lg:grid-cols-3">
            <Card className="overflow-hidden pt-0">
              <div className="border-b bg-muted/30 p-4">
                <Image
                  src="/images/feature-versioning.svg"
                  alt="Document versioning from v1 to v2"
                  width={400}
                  height={220}
                  className="h-auto w-full rounded-lg"
                />
              </div>
              <CardHeader>
                <div className="flex items-center gap-2 text-primary">
                  <History className="size-4" aria-hidden="true" />
                  <span className="text-xs font-semibold uppercase tracking-wide">Versioning</span>
                </div>
                <CardTitle className="text-lg">Track every PDF revision</CardTitle>
                <CardDescription>
                  Upload new versions without losing history. Compare answers against v1, promote v2
                  automatically, or open any historical PDF directly.
                </CardDescription>
              </CardHeader>
            </Card>

            <Card className="overflow-hidden pt-0">
              <div className="border-b bg-muted/30 p-4">
                <Image
                  src="/images/feature-citations.svg"
                  alt="Grounded chat answers with clickable page citations"
                  width={400}
                  height={220}
                  className="h-auto w-full rounded-lg"
                />
              </div>
              <CardHeader>
                <div className="flex items-center gap-2 text-primary">
                  <FileSearch className="size-4" aria-hidden="true" />
                  <span className="text-xs font-semibold uppercase tracking-wide">Citations</span>
                </div>
                <CardTitle className="text-lg">Inspect exact source passages</CardTitle>
                <CardDescription>
                  Every response includes numbered citations. Click any source badge to open the
                  excerpt drawer and jump straight to the underlying PDF.
                </CardDescription>
              </CardHeader>
            </Card>

            <Card className="flex flex-col justify-between">
              <CardHeader className="space-y-3">
                <div className="flex items-center gap-2 text-primary">
                  <Layers className="size-4" aria-hidden="true" />
                  <span className="text-xs font-semibold uppercase tracking-wide">Scoped Chat</span>
                </div>
                <CardTitle className="text-lg">Query one or many documents</CardTitle>
                <CardDescription>
                  Switch seamlessly between searching your entire library, selecting a focused
                  subset of PDFs, or pinning a single version.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 pt-2">
                <div className="rounded-xl border bg-muted/40 p-3.5 text-xs">
                  <div className="flex items-center justify-between font-medium">
                    <span>All Documents</span>
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                      Default
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    Retrieve across your latest completed versions.
                  </p>
                </div>
                <div className="rounded-xl border bg-muted/40 p-3.5 text-xs">
                  <div className="flex items-center justify-between font-medium">
                    <span>Multi-Document Selection</span>
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-secondary-foreground">
                      Flexible
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    Compare contracts, resumes, or specs side by side.
                  </p>
                </div>
                <div className="rounded-xl border bg-muted/40 p-3.5 text-xs">
                  <div className="flex items-center justify-between font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <Lock className="size-3.5 text-primary" aria-hidden="true" />
                      Strict User Isolation
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    Documents and conversations stay scoped to your account.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>

        {/* How It Works */}
        <section className="border-t bg-muted/25">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
            <div className="mb-8 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-semibold tracking-wider text-primary uppercase">
                  Workflow
                </p>
                <h2 className="text-2xl font-semibold tracking-tight">
                  From raw PDF to verified answers in three steps
                </h2>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Card>
                <CardHeader>
                  <div className="mb-1 inline-flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Upload className="size-4" aria-hidden="true" />
                  </div>
                  <CardTitle className="text-base">1. Upload & Index</CardTitle>
                  <CardDescription>
                    Drop in PDFs up to your workspace. Pages are extracted, chunked, and indexed
                    automatically with version tracking.
                  </CardDescription>
                </CardHeader>
              </Card>

              <Card>
                <CardHeader>
                  <div className="mb-1 inline-flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <MessageSquareText className="size-4" aria-hidden="true" />
                  </div>
                  <CardTitle className="text-base">2. Scope & Ask</CardTitle>
                  <CardDescription>
                    Ask questions across all files or pick specific documents and versions right
                    inside the chat composer.
                  </CardDescription>
                </CardHeader>
              </Card>

              <Card>
                <CardHeader>
                  <div className="mb-1 inline-flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <FileSearch className="size-4" aria-hidden="true" />
                  </div>
                  <CardTitle className="text-base">3. Verify Sources</CardTitle>
                  <CardDescription>
                    Open cited excerpts in the side panel or launch the original PDF in a new tab to
                    confirm every detail.
                  </CardDescription>
                </CardHeader>
              </Card>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t bg-background">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-8 sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-3">
            <ViralLensLogo />
            <span className="text-xs text-muted-foreground">
              Private, version-aware document chat.
            </span>
          </div>
          <nav className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            {status === 'authenticated' && user ? (
              <>
                <Link href="/dashboard" className="hover:text-foreground">
                  Overview
                </Link>
                <Link href="/documents" className="hover:text-foreground">
                  Documents
                </Link>
                <Link href="/chat" className="hover:text-foreground">
                  Chat
                </Link>
              </>
            ) : (
              <>
                <Link href="/login" className="hover:text-foreground">
                  Sign in
                </Link>
                <Link href="/signup" className="hover:text-foreground">
                  Create account
                </Link>
              </>
            )}
          </nav>
        </div>
      </footer>
    </div>
  );
}
