import { Button } from '@/components/ui/button';

export default function Home() {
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
        <div className="flex items-center gap-3">
          <Button type="button" disabled>
            Upload Document (Coming Soon)
          </Button>
          <Button type="button" variant="outline" disabled>
            Open Chat
          </Button>
        </div>
      </div>
    </main>
  );
}
