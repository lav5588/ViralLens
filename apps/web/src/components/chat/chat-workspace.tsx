'use client';

import type {
  Citation,
  ConversationSummary,
  DocumentSummary,
  DocumentVersion,
  Message,
} from '@virallens/shared';
import {
  AlertCircle,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Info,
  Menu,
  MessageSquare,
  Pencil,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { ChatWorkspaceSkeleton } from '@/components/chat/chat-workspace-skeleton';
import { CitationCard } from '@/components/chat/citation-card';
import { MarkdownContent } from '@/components/chat/markdown-content';
import { ScopeSelector } from '@/components/chat/scope-selector';
import { SourceViewer } from '@/components/chat/source-viewer';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { ApiClientError } from '@/lib/api-client';
import {
  createConversation,
  deleteConversation,
  getConversationMessages,
  listConversations,
  renameConversation,
  sendChatMessage,
  updateConversationSelection,
} from '@/lib/chat-client';
import {
  clearPendingChatScope,
  formatActiveScopeLabel,
  getSelectedDocumentIds,
  getSelectedTargets,
  normalizeScopeSelection,
  readPendingChatScope,
  type ScopeState,
} from '@/lib/chat-scope';
import { listDocumentVersions, listDocuments } from '@/lib/documents-client';
import { cn } from 'cn';

const ACTIVE_CONVERSATION_STORAGE_KEY = 'virallens_active_conversation_id';

function writeStoredConversationId(conversationId: string | null): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (conversationId) {
      window.sessionStorage.setItem(ACTIVE_CONVERSATION_STORAGE_KEY, conversationId);
    } else {
      window.sessionStorage.removeItem(ACTIVE_CONVERSATION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function getConversationLabel(conversation: ConversationSummary): string {
  const title = conversation.title?.trim();
  return title && title.length > 0 ? title : 'New conversation';
}

export function ChatWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialDocParam = searchParams?.get('documentId') ?? null;
  const initialVersionParam = searchParams?.get('versionId') ?? null;
  const initialConversationParam = searchParams?.get('conversationId') ?? null;

  const [documents, setDocuments] = React.useState<DocumentSummary[]>([]);
  const [versions, setVersions] = React.useState<DocumentVersion[]>([]);
  const [conversations, setConversations] = React.useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [scope, setScope] = React.useState<ScopeState>(() =>
    normalizeScopeSelection({
      documentId: initialDocParam,
      versionId: initialVersionParam,
    }),
  );

  React.useEffect(() => {
    if (initialDocParam || initialConversationParam) {
      return;
    }
    const timer = setTimeout(() => {
      const pending = readPendingChatScope();
      if (pending) {
        setScope(normalizeScopeSelection({ documentTargets: [pending] }));
        clearPendingChatScope();
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [initialDocParam, initialConversationParam]);

  const [draft, setDraft] = React.useState('');
  const [selectedCitation, setSelectedCitation] = React.useState<Citation | null>(null);
  const [expandedSourceMessageIds, setExpandedSourceMessageIds] = React.useState<
    Record<string, boolean>
  >({});
  const [editingConversationId, setEditingConversationId] = React.useState<string | null>(null);
  const [editingTitle, setEditingTitle] = React.useState('');
  const [savingConversationId, setSavingConversationId] = React.useState<string | null>(null);
  const [confirmDeleteConversationId, setConfirmDeleteConversationId] = React.useState<
    string | null
  >(null);
  const [deletingConversationId, setDeletingConversationId] = React.useState<string | null>(null);
  const [conversationActionError, setConversationActionError] = React.useState<string | null>(null);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = React.useState(false);

  const [isInitialLoading, setIsInitialLoading] = React.useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = React.useState(false);
  const [isLoadingVersions, setIsLoadingVersions] = React.useState(false);
  const [isSending, setIsSending] = React.useState(false);

  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [sendError, setSendError] = React.useState<string | null>(null);
  const [failedPrompt, setFailedPrompt] = React.useState<string | null>(null);

  const messageListRef = React.useRef<HTMLDivElement | null>(null);

  const syncUrlConversation = React.useCallback(
    (conversationId: string | null) => {
      writeStoredConversationId(conversationId);
      const nextParams = new URLSearchParams(searchParams?.toString() ?? '');
      if (conversationId) {
        nextParams.set('conversationId', conversationId);
        nextParams.delete('documentId');
        nextParams.delete('versionId');
      } else {
        nextParams.delete('conversationId');
      }
      const query = nextParams.toString();
      router.replace(query ? `/chat?${query}` : '/chat');
    },
    [router, searchParams],
  );

  const loadConversationThread = React.useCallback(async (conversationId: string) => {
    setIsLoadingMessages(true);
    setSendError(null);
    setFailedPrompt(null);
    setSelectedCitation(null);
    try {
      const detail = await getConversationMessages(conversationId);
      setActiveConversationId(detail.conversation.id);
      setMessages(detail.messages);
      setScope(
        normalizeScopeSelection({
          documentId: detail.conversation.selectedDocumentId,
          versionId: detail.conversation.selectedVersionId,
        }),
      );
      writeStoredConversationId(detail.conversation.id);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 404) {
        setActiveConversationId(null);
        setMessages([]);
        writeStoredConversationId(null);
      } else {
        setSendError(
          error instanceof Error ? error.message : 'Failed to load conversation history.',
        );
      }
    } finally {
      setIsLoadingMessages(false);
    }
  }, []);

  const fetchWorkspaceData = React.useCallback(async () => {
    const [docsRes, convsRes] = await Promise.all([
      listDocuments({ page: 1, limit: 100 }),
      listConversations({ page: 1, limit: 50 }),
    ]);

    const targetConvId = initialConversationParam ?? null;

    let detail: Awaited<ReturnType<typeof getConversationMessages>> | null = null;
    if (targetConvId) {
      const exists = convsRes.items.some((item) => item.id === targetConvId);
      if (exists || initialConversationParam) {
        try {
          detail = await getConversationMessages(targetConvId);
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 404) {
            writeStoredConversationId(null);
          } else {
            throw error;
          }
        }
      } else {
        writeStoredConversationId(null);
      }
    }

    return { docsRes, convsRes, detail };
  }, [initialConversationParam]);

  const reloadWorkspace = React.useCallback(async () => {
    setIsInitialLoading(true);
    setLoadError(null);
    try {
      const { docsRes, convsRes, detail } = await fetchWorkspaceData();
      setDocuments(docsRes.items);
      setConversations(convsRes.items);
      if (detail) {
        setActiveConversationId(detail.conversation.id);
        setMessages(detail.messages);
        setScope(
          normalizeScopeSelection({
            documentId: detail.conversation.selectedDocumentId,
            versionId: detail.conversation.selectedVersionId,
          }),
        );
        writeStoredConversationId(detail.conversation.id);
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Failed to load chat workspace.');
    } finally {
      setIsInitialLoading(false);
    }
  }, [fetchWorkspaceData]);

  React.useEffect(() => {
    let cancelled = false;
    fetchWorkspaceData()
      .then(({ docsRes, convsRes, detail }) => {
        if (cancelled) {
          return;
        }
        setDocuments(docsRes.items);
        setConversations(convsRes.items);
        if (detail) {
          setActiveConversationId(detail.conversation.id);
          setMessages(detail.messages);
          setScope(
            normalizeScopeSelection({
              documentId: detail.conversation.selectedDocumentId,
              versionId: detail.conversation.selectedVersionId,
            }),
          );
          writeStoredConversationId(detail.conversation.id);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : 'Failed to load chat workspace.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsInitialLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fetchWorkspaceData]);

  React.useEffect(() => {
    const documentId = scope.documentId;
    if (!documentId) {
      return;
    }

    let cancelled = false;
    listDocumentVersions(documentId, { page: 1, limit: 100 })
      .then((res) => {
        if (!cancelled) {
          setVersions(res.items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setVersions([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingVersions(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [scope.documentId]);

  React.useEffect(() => {
    const container = messageListRef.current;
    if (!container) {
      return;
    }
    container.scrollTop = container.scrollHeight;
  }, [activeConversationId, isLoadingMessages, messages.length, isSending]);

  async function handleScopeChange(nextScope: ScopeState) {
    const normalized = normalizeScopeSelection(nextScope);
    if (!normalized.documentId) {
      setVersions([]);
      setIsLoadingVersions(false);
    } else if (normalized.documentId !== scope.documentId) {
      setIsLoadingVersions(true);
    }
    setScope(normalized);
    setSendError(null);

    if (activeConversationId) {
      const selectedIds = getSelectedDocumentIds(normalized);
      if (selectedIds.length <= 1) {
        try {
          const updated = await updateConversationSelection(activeConversationId, {
            documentId: normalized.documentId,
            versionId: normalized.versionId,
          });
          setConversations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        } catch (error) {
          setSendError(
            error instanceof Error ? error.message : 'Failed to update conversation scope.',
          );
        }
      }
    }
  }

  function handleNewChat() {
    setActiveConversationId(null);
    setMessages([]);
    setSelectedCitation(null);
    setSendError(null);
    setFailedPrompt(null);
    setIsMobileSidebarOpen(false);
    syncUrlConversation(null);
  }

  async function handleSelectConversation(conversationId: string) {
    setIsMobileSidebarOpen(false);
    if (conversationId === activeConversationId) {
      return;
    }
    syncUrlConversation(conversationId);
    await loadConversationThread(conversationId);
  }

  function startRenamingConversation(conv: ConversationSummary) {
    setEditingConversationId(conv.id);
    setEditingTitle(conv.title ?? '');
    setConfirmDeleteConversationId(null);
    setConversationActionError(null);
  }

  async function handleRenameConversation(conversationId: string) {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setConversationActionError('Conversation name cannot be empty.');
      return;
    }
    setSavingConversationId(conversationId);
    setConversationActionError(null);
    try {
      const updated = await renameConversation(conversationId, { title: trimmed });
      setConversations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setEditingConversationId(null);
      setEditingTitle('');
    } catch (error) {
      setConversationActionError(
        error instanceof Error ? error.message : 'Failed to rename conversation.',
      );
    } finally {
      setSavingConversationId(null);
    }
  }

  async function handleDeleteConversation(conversationId: string) {
    setDeletingConversationId(conversationId);
    setConversationActionError(null);
    try {
      await deleteConversation(conversationId);
      setConversations((prev) => prev.filter((item) => item.id !== conversationId));
      setConfirmDeleteConversationId(null);
      if (editingConversationId === conversationId) {
        setEditingConversationId(null);
      }
      if (activeConversationId === conversationId) {
        handleNewChat();
      }
    } catch (error) {
      setConversationActionError(
        error instanceof Error ? error.message : 'Failed to delete conversation.',
      );
    } finally {
      setDeletingConversationId(null);
    }
  }

  async function submitQuestion(questionText: string) {
    const trimmed = questionText.trim();
    if (!trimmed || isSending) {
      return;
    }

    setIsSending(true);
    setSendError(null);
    setFailedPrompt(null);

    let newlyCreatedConversationId: string | null = null;
    try {
      const selectedIds = getSelectedDocumentIds(scope);
      const selectedTargets = getSelectedTargets(scope);
      let conversationId = activeConversationId;
      if (!conversationId) {
        const created = await createConversation({
          documentId: selectedIds.length === 1 ? scope.documentId : null,
          versionId: selectedIds.length === 1 ? scope.versionId : null,
        });
        conversationId = created.id;
        newlyCreatedConversationId = created.id;
      }

      const response = await sendChatMessage(conversationId, {
        content: trimmed,
        documentId: selectedIds.length === 1 ? scope.documentId : null,
        documentIds: selectedIds.length > 1 ? selectedIds : undefined,
        documentTargets:
          selectedTargets.length > 0
            ? selectedTargets.map((t) => ({
                documentId: t.documentId,
                versionId: t.versionId ?? null,
              }))
            : undefined,
        versionId: selectedIds.length === 1 ? scope.versionId : null,
      });

      if (newlyCreatedConversationId) {
        setActiveConversationId(response.conversation.id);
        syncUrlConversation(response.conversation.id);
      }

      setMessages((prev) => [...prev, response.userMessage, response.assistantMessage]);
      setConversations((prev) => {
        const others = prev.filter((item) => item.id !== response.conversation.id);
        return [response.conversation, ...others];
      });
      setDraft('');
    } catch (error) {
      if (newlyCreatedConversationId) {
        void deleteConversation(newlyCreatedConversationId).catch(() => {
          // Best-effort cleanup so failed first messages never leave empty conversations.
        });
      }
      setFailedPrompt(trimmed);
      if (error instanceof ApiClientError) {
        setSendError(error.message);
      } else if (error instanceof Error) {
        setSendError(error.message);
      } else {
        setSendError('Network error while sending message. Please try again.');
      }
    } finally {
      setIsSending(false);
    }
  }

  function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuestion(draft);
  }

  function handleComposerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitQuestion(draft);
    }
  }

  const hasDocuments = documents.length > 0;
  const hasReadyDocument = documents.some((doc) => doc.currentVersionId !== null);
  const activeScopeLabel = formatActiveScopeLabel(scope, documents, versions);

  if (isInitialLoading) {
    return <ChatWorkspaceSkeleton />;
  }

  if (loadError) {
    return (
      <Alert variant="destructive" className="my-4">
        <AlertCircle className="size-4" aria-hidden="true" />
        <AlertTitle>Unable to load chat workspace</AlertTitle>
        <AlertDescription className="flex flex-col gap-3">
          <span>{loadError}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void reloadWorkspace()}
            className="w-fit"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Retry</span>
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div
      className={cn(
        'grid min-h-0 flex-1 gap-4',
        selectedCitation
          ? 'lg:grid-cols-[260px_minmax(0,1fr)_380px]'
          : 'lg:grid-cols-[260px_minmax(0,1fr)]',
      )}
    >
      {/* Mobile Conversations Backdrop */}
      {isMobileSidebarOpen ? (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setIsMobileSidebarOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      {/* Conversation History Sidebar */}
      <aside
        aria-label="Conversation history"
        className={cn(
          'flex min-h-0 min-w-0 flex-col gap-3 border bg-card p-3 text-card-foreground',
          isMobileSidebarOpen
            ? 'fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] rounded-r-xl shadow-xl lg:static lg:z-auto lg:w-auto lg:max-w-none lg:rounded-xl lg:shadow-none'
            : 'hidden rounded-xl lg:flex',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Conversations
          </h2>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={handleNewChat}
              className="shrink-0"
            >
              <Pencil className="size-3" aria-hidden="true" />
              <span>New chat</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() => setIsMobileSidebarOpen(false)}
              aria-label="Close conversations"
              className="lg:hidden"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {conversationActionError ? (
          <p className="rounded-md bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
            {conversationActionError}
          </p>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {conversations.length === 0 ? (
            <p className="px-2 py-4 text-xs text-muted-foreground">
              No conversations yet. Ask a question to start one.
            </p>
          ) : (
            conversations.map((conv) => {
              const isActive = conv.id === activeConversationId;
              const isEditing = editingConversationId === conv.id;
              const isConfirmingDelete = confirmDeleteConversationId === conv.id;
              const isBusy = savingConversationId === conv.id || deletingConversationId === conv.id;

              if (isEditing) {
                return (
                  <form
                    key={conv.id}
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleRenameConversation(conv.id);
                    }}
                    className="flex items-center gap-1 rounded-lg border bg-background p-1"
                  >
                    <Input
                      value={editingTitle}
                      onChange={(event) => setEditingTitle(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          setEditingConversationId(null);
                          setConversationActionError(null);
                        }
                      }}
                      aria-label="Conversation name"
                      placeholder="Conversation name"
                      disabled={isBusy}
                      autoFocus
                      className="h-7 min-w-0 flex-1 px-2 text-xs"
                    />
                    <Button
                      type="submit"
                      variant="ghost"
                      size="icon-xs"
                      disabled={isBusy}
                      aria-label="Save conversation name"
                    >
                      <Check className="size-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={isBusy}
                      onClick={() => {
                        setEditingConversationId(null);
                        setConversationActionError(null);
                      }}
                      aria-label="Cancel rename"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                  </form>
                );
              }

              if (isConfirmingDelete) {
                return (
                  <div
                    key={conv.id}
                    className="flex items-center justify-between gap-1 rounded-lg border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-xs"
                  >
                    <span className="truncate text-[11px] font-medium text-foreground">
                      Delete chat?
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="destructive"
                        size="xs"
                        disabled={isBusy}
                        onClick={() => void handleDeleteConversation(conv.id)}
                        data-testid={`confirm-delete-conversation-${conv.id}`}
                      >
                        {isBusy ? '...' : 'Delete'}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteConversationId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={conv.id}
                  className={cn(
                    'group flex w-full items-center gap-1 rounded-lg pr-1 text-xs transition-colors',
                    isActive
                      ? 'bg-secondary font-medium text-secondary-foreground'
                      : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void handleSelectConversation(conv.id)}
                    aria-current={isActive ? 'page' : undefined}
                    data-testid={`conversation-item-${conv.id}`}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <MessageSquare className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{getConversationLabel(conv)}</span>
                  </button>
                  <div
                    className={cn(
                      'flex shrink-0 items-center gap-0.5 transition-opacity',
                      isActive
                        ? 'opacity-100'
                        : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
                    )}
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => startRenamingConversation(conv)}
                      aria-label={`Rename ${getConversationLabel(conv)}`}
                      title="Rename conversation"
                      data-testid={`rename-conversation-${conv.id}`}
                    >
                      <Pencil className="size-3" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => {
                        setConfirmDeleteConversationId(conv.id);
                        setEditingConversationId(null);
                        setConversationActionError(null);
                      }}
                      aria-label={`Delete ${getConversationLabel(conv)}`}
                      title="Delete conversation"
                      data-testid={`delete-conversation-${conv.id}`}
                    >
                      <Trash2 className="size-3" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Chat Panel */}
      <section
        aria-label="Chat workspace"
        className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card text-card-foreground"
      >
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2 lg:hidden">
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              onClick={() => setIsMobileSidebarOpen(true)}
              aria-label="Open conversations"
              data-testid="mobile-conversations-toggle"
            >
              <Menu className="size-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={handleNewChat}
              data-testid="mobile-new-chat-button"
            >
              <Pencil className="size-3" aria-hidden="true" />
              <span>New chat</span>
            </Button>
          </div>
          <span className="truncate text-xs text-muted-foreground">
            {activeConversationId
              ? getConversationLabel(
                  conversations.find((c) => c.id === activeConversationId) ?? {
                    id: activeConversationId,
                    title: null,
                    selectedDocumentId: null,
                    selectedVersionId: null,
                    createdAt: '',
                    updatedAt: '',
                  },
                )
              : 'New chat'}
          </span>
        </div>

        {!hasDocuments ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <FileText className="size-8 text-muted-foreground" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold">No documents uploaded yet</h2>
              <p className="max-w-md text-xs text-muted-foreground">
                Upload a PDF in your document library first so ViralLens can ground answers in your
                sources.
              </p>
            </div>
            <Link
              href="/documents"
              className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
            >
              Go to document library
            </Link>
          </div>
        ) : (
          <>
            {!hasReadyDocument ? (
              <div className="border-b px-4 pt-3">
                <Alert>
                  <Info className="size-4" aria-hidden="true" />
                  <AlertTitle>Documents are processing</AlertTitle>
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Your uploaded PDFs are still being processed. Grounded retrieval will work
                      once at least one version completes.
                    </span>
                    <Link
                      href="/documents"
                      className={cn(buttonVariants({ variant: 'outline', size: 'xs' }))}
                    >
                      View status
                    </Link>
                  </AlertDescription>
                </Alert>
              </div>
            ) : null}

            {/* Message List */}
            <div
              ref={messageListRef}
              className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
              data-testid="message-list"
              aria-live="polite"
            >
              {isLoadingMessages ? (
                <div className="space-y-4 py-2" role="status" aria-live="polite">
                  <span className="sr-only">Loading messages...</span>
                  <div className="ml-auto w-2/3 space-y-2 rounded-xl border p-3 sm:p-4">
                    <Skeleton className="h-3 w-10" />
                    <Skeleton className="h-4 w-full" />
                  </div>
                  <div className="w-5/6 space-y-2 rounded-xl border p-3 sm:p-4">
                    <Skeleton className="h-3 w-16" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-11/12" />
                    <Skeleton className="h-4 w-3/4" />
                  </div>
                </div>
              ) : messages.length === 0 ? (
                <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 text-center">
                  <BookOpenCheck className="size-7 text-muted-foreground" aria-hidden="true" />
                  <h2 className="text-sm font-semibold">Ask a question about your documents</h2>
                  <p className="max-w-md text-xs text-muted-foreground">
                    Answers are grounded strictly in retrieved evidence with clickable citations to
                    the exact page and excerpt.
                  </p>
                </div>
              ) : (
                messages.map((message) => {
                  const isUser = message.role === 'USER';
                  const isNoAnswer = !isUser && message.citations.length === 0;

                  return (
                    <article
                      key={message.id}
                      data-testid={`message-${message.role.toLowerCase()}`}
                      className={cn(
                        'flex min-w-0 flex-col gap-2 overflow-hidden rounded-xl border p-3 sm:p-4',
                        isUser
                          ? 'ml-auto max-w-[85%] border-primary/20 bg-primary/5'
                          : 'mr-auto w-full border-border bg-background',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {isUser ? 'You' : 'ViralLens'}
                        </span>
                        {isNoAnswer ? (
                          <Badge variant="secondary" className="text-[11px]">
                            Insufficient evidence
                          </Badge>
                        ) : null}
                      </div>

                      {isUser ? (
                        <div className="space-y-1.5">
                          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground sm:text-sm">
                            {message.content}
                          </p>
                          {message.scopedDocuments !== undefined ? (
                            <div
                              className="flex flex-wrap items-center gap-1 pt-0.5"
                              data-testid={`message-scope-${message.id}`}
                            >
                              {message.scopedDocuments.length === 0 ? (
                                <span className="inline-flex items-center gap-1 rounded-md border bg-background/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                  <FileText
                                    className="size-2.5 shrink-0 text-primary"
                                    aria-hidden="true"
                                  />
                                  <span>All docs (latest)</span>
                                </span>
                              ) : (
                                message.scopedDocuments.map((doc) => (
                                  <span
                                    key={`${doc.documentId}-${doc.versionId ?? 'latest'}`}
                                    className="inline-flex max-w-[180px] items-center gap-1 rounded-md border border-primary/20 bg-background/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                                    title={doc.documentTitle}
                                  >
                                    <FileText
                                      className="size-2.5 shrink-0 text-primary"
                                      aria-hidden="true"
                                    />
                                    <span className="truncate">{doc.documentTitle}</span>
                                    {doc.versionNumber ? (
                                      <span className="shrink-0 text-primary">
                                        v{doc.versionNumber}
                                      </span>
                                    ) : null}
                                  </span>
                                ))
                              )}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <MarkdownContent content={message.content} />
                      )}

                      {!isUser && message.citations.length > 0 ? (
                        <div className="mt-2 min-w-0 border-t pt-2.5">
                          <button
                            type="button"
                            aria-expanded={Boolean(expandedSourceMessageIds[message.id])}
                            data-testid={`toggle-sources-${message.id}`}
                            onClick={() =>
                              setExpandedSourceMessageIds((prev) => ({
                                ...prev,
                                [message.id]: !prev[message.id],
                              }))
                            }
                            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
                          >
                            {expandedSourceMessageIds[message.id] ? (
                              <ChevronDown className="size-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="size-3.5" aria-hidden="true" />
                            )}
                            <span>Sources ({message.citations.length})</span>
                          </button>

                          {expandedSourceMessageIds[message.id] ? (
                            <div className="mt-2 grid min-w-0 gap-2">
                              {message.citations.map((citation) => (
                                <CitationCard
                                  key={citation.id}
                                  citation={citation}
                                  isSelected={selectedCitation?.id === citation.id}
                                  onSelect={(selected) => setSelectedCitation(selected)}
                                />
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </article>
                  );
                })
              )}

              {isSending ? (
                <div
                  className="mr-auto w-full space-y-2 rounded-xl border p-3 sm:p-4"
                  role="status"
                  aria-live="polite"
                >
                  <span className="sr-only">
                    Searching selected documents and generating grounded answer...
                  </span>
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-5/6" />
                  <Skeleton className="h-4 w-2/3" />
                </div>
              ) : null}

              {sendError ? (
                <Alert variant="destructive" role="alert">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertTitle>Request failed</AlertTitle>
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <span>{sendError}</span>
                    {failedPrompt ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => void submitQuestion(failedPrompt)}
                      >
                        <RefreshCw className="size-3" aria-hidden="true" />
                        <span>Retry</span>
                      </Button>
                    ) : null}
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>

            {/* Composer */}
            <form onSubmit={handleFormSubmit} className="border-t p-3">
              <div className="flex flex-col gap-2 rounded-xl border bg-background px-3 py-2.5 shadow-xs focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
                <label htmlFor="chat-composer" className="sr-only">
                  Ask a question
                </label>
                <Textarea
                  id="chat-composer"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder="Ask a question grounded in your documents..."
                  rows={2}
                  disabled={isSending}
                  className="min-h-12 resize-none border-0 bg-transparent px-2.5 py-2 text-xs shadow-none focus-visible:border-0 focus-visible:ring-0 sm:text-sm dark:bg-transparent"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                  <ScopeSelector
                    documents={documents}
                    versions={versions}
                    scope={scope}
                    isLoadingVersions={isLoadingVersions}
                    disabled={isSending || !hasDocuments}
                    onChange={(next) => void handleScopeChange(next)}
                    listDocumentsFn={listDocuments}
                    listDocumentVersionsFn={listDocumentVersions}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isSending || draft.trim().length === 0}
                    aria-label="Send message"
                    className="h-7 px-3 text-xs"
                  >
                    <Send className="size-3.5" aria-hidden="true" />
                    <span>{isSending ? 'Sending...' : 'Send'}</span>
                  </Button>
                </div>
              </div>

              <span data-testid="active-scope-indicator" className="sr-only">
                Searching: {activeScopeLabel}
              </span>
            </form>
          </>
        )}
      </section>

      {/* Citation Source Viewer */}
      {selectedCitation ? (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50 lg:hidden"
            onClick={() => setSelectedCitation(null)}
            aria-hidden="true"
          />
          <SourceViewer
            key={selectedCitation.documentVersionId}
            citation={selectedCitation}
            onClose={() => setSelectedCitation(null)}
          />
        </>
      ) : null}
    </div>
  );
}
