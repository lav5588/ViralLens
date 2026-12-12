'use client';

import { AuthGuard } from '@/components/auth/auth-guard';
import { DocumentLibrary } from '@/components/documents/document-library';
import { WorkspaceHeader } from '@/components/layout/workspace-header';

export default function DocumentsPage() {
  return (
    <AuthGuard>
      <div className="flex min-h-screen flex-col bg-background text-foreground">
        <WorkspaceHeader />
        <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col p-6">
          <DocumentLibrary />
        </main>
      </div>
    </AuthGuard>
  );
}
