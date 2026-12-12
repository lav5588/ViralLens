'use client';

import * as React from 'react';
import { AuthGuard } from '@/components/auth/auth-guard';
import { ChatWorkspace } from '@/components/chat/chat-workspace';
import { WorkspaceHeader } from '@/components/layout/workspace-header';

export default function ChatPage() {
  return (
    <AuthGuard>
      <div className="flex min-h-screen flex-col bg-background text-foreground">
        <WorkspaceHeader />
        <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col p-6">
          <React.Suspense
            fallback={
              <div
                className="flex flex-1 items-center justify-center rounded-xl border bg-card p-8 text-sm text-muted-foreground"
                role="status"
              >
                Loading chat workspace...
              </div>
            }
          >
            <ChatWorkspace />
          </React.Suspense>
        </main>
      </div>
    </AuthGuard>
  );
}
