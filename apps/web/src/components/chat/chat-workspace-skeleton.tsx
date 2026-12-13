import { Skeleton } from '@/components/ui/skeleton';

export function ChatWorkspaceSkeleton() {
  return (
    <div
      className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]"
      role="status"
      aria-live="polite"
    >
      <span className="sr-only">Loading chat workspace...</span>

      {/* Sidebar skeleton */}
      <div className="hidden flex-col gap-3 rounded-xl border bg-card p-3 lg:flex">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-6 w-20 rounded-md" />
        </div>
        <div className="space-y-2 pt-1">
          <Skeleton className="h-8 w-full rounded-lg" />
          <Skeleton className="h-8 w-full rounded-lg" />
          <Skeleton className="h-8 w-4/5 rounded-lg" />
          <Skeleton className="h-8 w-5/6 rounded-lg" />
        </div>
      </div>

      {/* Main chat skeleton */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
        <div className="flex items-center gap-2 border-b px-3 py-2 lg:hidden">
          <Skeleton className="h-7 w-7 rounded-md" />
          <Skeleton className="h-7 w-24 rounded-md" />
        </div>
        <div className="flex-1 space-y-4 p-4">
          <div className="ml-auto w-2/3 space-y-2 rounded-xl border p-3">
            <Skeleton className="h-3 w-10" />
            <Skeleton className="h-4 w-full" />
          </div>
          <div className="w-4/5 space-y-2 rounded-xl border p-3">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        </div>
        <div className="border-t p-3">
          <div className="space-y-3 rounded-xl border p-3">
            <Skeleton className="h-10 w-full" />
            <div className="flex items-center justify-between border-t pt-2">
              <div className="flex items-center gap-1.5">
                <Skeleton className="h-7 w-28 rounded-md" />
                <Skeleton className="h-7 w-24 rounded-md" />
              </div>
              <Skeleton className="h-7 w-16 rounded-md" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
