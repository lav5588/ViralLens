import Link from 'next/link';
import { ArrowLeft, FileSearch, MessageSquare } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { cn } from 'cn';

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-6 py-12 text-foreground">
      <div className="flex w-full max-w-md flex-col items-center rounded-2xl border bg-card p-8 text-center shadow-sm">
        <div className="mb-6 w-48" aria-hidden="true">
          <svg
            viewBox="0 0 240 160"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="h-auto w-full"
          >
            {/* Background document sheet */}
            <rect
              x="44"
              y="18"
              width="118"
              height="128"
              rx="14"
              className="fill-muted stroke-border"
              strokeWidth="2"
            />
            <rect x="62" y="40" width="60" height="8" rx="4" className="fill-primary/25" />
            <rect x="62" y="58" width="82" height="6" rx="3" className="fill-muted-foreground/25" />
            <rect x="62" y="72" width="74" height="6" rx="3" className="fill-muted-foreground/20" />
            <rect x="62" y="86" width="52" height="6" rx="3" className="fill-muted-foreground/20" />

            {/* Floating coral 404 tag */}
            <rect x="22" y="98" width="62" height="28" rx="14" className="fill-destructive" />
            <text
              x="53"
              y="116"
              textAnchor="middle"
              fill="#ffffff"
              fontSize="13"
              fontWeight="700"
              fontFamily="var(--font-mono), monospace"
            >
              404
            </text>

            {/* Magnifying lens */}
            <circle cx="154" cy="86" r="34" className="fill-card stroke-primary" strokeWidth="4" />
            <circle cx="154" cy="86" r="24" className="fill-primary/10" />
            <path
              d="M144 77c4-4 11-5 17-2"
              className="stroke-primary/60"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <path
              d="M148 86h12M154 80v12"
              className="stroke-primary"
              strokeWidth="2.5"
              strokeLinecap="round"
              transform="rotate(45 154 86)"
            />
            <line
              x1="179"
              y1="111"
              x2="202"
              y2="134"
              className="stroke-primary"
              strokeWidth="6"
              strokeLinecap="round"
            />
          </svg>
        </div>

        <p className="text-xs font-semibold uppercase tracking-wider text-primary">
          Page not found
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          We couldn&apos;t find that page
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The route you requested doesn&apos;t exist or may have been moved. Jump back into your
          workspace below.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <Link
            href="/dashboard"
            className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>Back to overview</span>
          </Link>
          <Link
            href="/documents"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
          >
            <FileSearch className="size-3.5" aria-hidden="true" />
            <span>Documents</span>
          </Link>
          <Link href="/chat" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}>
            <MessageSquare className="size-3.5" aria-hidden="true" />
            <span>Chat</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
