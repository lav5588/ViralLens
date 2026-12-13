'use client';

import * as React from 'react';
import { AuthGuard } from '@/components/auth/auth-guard';
import { ChatWorkspace } from '@/components/chat/chat-workspace';
import { ChatWorkspaceSkeleton } from '@/components/chat/chat-workspace-skeleton';
import { WorkspaceHeader } from '@/components/layout/workspace-header';

export default function ChatPage() {
  return (
    <AuthGuard>
      <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
        <WorkspaceHeader />
        <main className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col p-3 sm:p-6">
          <React.Suspense fallback={<ChatWorkspaceSkeleton />}>
            <ChatWorkspace />
          </React.Suspense>
        </main>
      </div>
    </AuthGuard>
  );
}
