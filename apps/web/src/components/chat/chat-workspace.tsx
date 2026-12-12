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
  FileText,
  Info,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { CitationCard } from '@/components/chat/citation-card';
import { MarkdownContent } from '@/components/chat/markdown-content';
import { ScopeSelector } from '@/components/chat/scope-selector';
import { SourceViewer } from '@/components/chat/source-viewer';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ApiClientError } from '@/lib/api-client';
import {
  createConversation,
  getConversationMessages,
  listConversations,
  sendChatMessage,
  updateConversationSelection,
} from '@/lib/chat-client';
import { formatActiveScopeLabel, normalizeScopeSelection, type ScopeState } from '@/lib/chat-scope';
import { listDocumentVersions, listDocuments } from '@/lib/documents-client';
import { cn } from 'cn';

const ACTIVE_CONVERSATION_STORAGE_KEY = 'virallens_active_conversation_id';

function readStoredConversationId(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.sessionStorage.getItem(ACTIVE_CONVERSATION_STORAGE_KEY);
  } catch {
    return null;
  }
}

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

  const [draft, setDraft] = React.useState('');
  const [selectedCitation, setSelectedCitation] = React.useState<Citation | null>(null);

  const [isInitialLoading, setIsInitialLoading] = React.useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = React.useState(false);
  const [isLoadingVersions, setIsLoadingVersions] = React.useState(false);
  const [isSending, setIsSending] = React.useState(false);

  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [sendError, setSendError] = React.useState<string | null>(null);
  const [failedPrompt, setFailedPrompt] = React.useState<string | null>(null);

  const messagesEndRef = React.useRef<HTMLDivElement | null>(null);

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

    const targetConvId =
      initialConversationParam ?? (initialDocParam ? null : readStoredConversationId());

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
  }, [initialConversationParam, initialDocParam]);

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
    messagesEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [messages.length, isSending]);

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
      try {
        const updated = await updateConversationSelection(activeConversationId, normalized);
        setConversations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      } catch (error) {
        setSendError(
          error instanceof Error ? error.message : 'Failed to update conversation scope.',
        );
      }
    }
  }

  function handleNewChat() {
    setActiveConversationId(null);
    setMessages([]);
    setSelectedCitation(null);
    setSendError(null);
    setFailedPrompt(null);
    syncUrlConversation(null);
  }

  async function handleSelectConversation(conversationId: string) {
    if (conversationId === activeConversationId) {
      return;
    }
    syncUrlConversation(conversationId);
    await loadConversationThread(conversationId);
  }

  async function submitQuestion(questionText: string) {
    const trimmed = questionText.trim();
    if (!trimmed || isSending) {
      return;
    }

    setIsSending(true);
    setSendError(null);
    setFailedPrompt(null);

    try {
      let conversationId = activeConversationId;
      if (!conversationId) {
        const created = await createConversation({
          documentId: scope.documentId,
          versionId: scope.documentId ? scope.versionId : null,
        });
        conversationId = created.id;
        setActiveConversationId(created.id);
        setConversations((prev) => [created, ...prev]);
        syncUrlConversation(created.id);
      }

      const response = await sendChatMessage(conversationId, {
        content: trimmed,
        documentId: scope.documentId,
        versionId: scope.documentId ? scope.versionId : null,
      });

      setMessages((prev) => [...prev, response.userMessage, response.assistantMessage]);
      setConversations((prev) => {
        const others = prev.filter((item) => item.id !== response.conversation.id);
        return [response.conversation, ...others];
      });
      setDraft('');
    } catch (error) {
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
    return (
      <div
        className="flex flex-1 items-center justify-center rounded-xl border bg-card p-8 text-sm text-muted-foreground"
        role="status"
      >
        Loading chat workspace...
      </div>
    );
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
        'grid flex-1 gap-4',
        selectedCitation
          ? 'lg:grid-cols-[240px_minmax(0,1fr)_380px]'
          : 'lg:grid-cols-[240px_minmax(0,1fr)]',
      )}
    >
      {/* Conversation History Sidebar */}
      <aside
        aria-label="Conversation history"
        className="flex flex-col gap-3 rounded-xl border bg-card p-3 text-card-foreground"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Conversations
          </h2>
          <Button type="button" variant="outline" size="xs" onClick={handleNewChat}>
            <Plus className="size-3" aria-hidden="true" />
            <span>New chat</span>
          </Button>
        </div>

        <div className="flex max-h-60 flex-col gap-1 overflow-y-auto lg:max-h-[calc(100vh-14rem)]">
          {conversations.length === 0 ? (
            <p className="px-2 py-4 text-xs text-muted-foreground">
              No conversations yet. Ask a question to start one.
            </p>
          ) : (
            conversations.map((conv) => {
              const isActive = conv.id === activeConversationId;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => void handleSelectConversation(conv.id)}
                  aria-current={isActive ? 'page' : undefined}
                  data-testid={`conversation-item-${conv.id}`}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors outline-none',
                    'focus-visible:ring-3 focus-visible:ring-ring/50',
                    isActive
                      ? 'bg-secondary font-medium text-secondary-foreground'
                      : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                  )}
                >
                  <MessageSquare className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{getConversationLabel(conv)}</span>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Chat Panel */}
      <section
        aria-label="Chat workspace"
        className="flex min-h-[540px] flex-col rounded-xl border bg-card text-card-foreground"
      >
        <div className="border-b p-4">
          <ScopeSelector
            documents={documents}
            versions={versions}
            scope={scope}
            isLoadingVersions={isLoadingVersions}
            disabled={isSending || !hasDocuments}
            onChange={(next) => void handleScopeChange(next)}
          />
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
              className="flex-1 space-y-4 overflow-y-auto p-4"
              data-testid="message-list"
              aria-live="polite"
            >
              {isLoadingMessages ? (
                <div className="py-8 text-center text-xs text-muted-foreground" role="status">
                  Loading messages...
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
                        'flex flex-col gap-2 rounded-xl border p-4',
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
                        <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                          {message.content}
                        </p>
                      ) : (
                        <MarkdownContent content={message.content} />
                      )}

                      {!isUser && message.citations.length > 0 ? (
                        <div className="mt-2 space-y-2 border-t pt-3">
                          <p className="text-xs font-medium text-muted-foreground">
                            Sources ({message.citations.length})
                          </p>
                          <div className="grid gap-2">
                            {message.citations.map((citation) => (
                              <CitationCard
                                key={citation.id}
                                citation={citation}
                                isSelected={selectedCitation?.id === citation.id}
                                onSelect={(selected) => setSelectedCitation(selected)}
                              />
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </article>
                  );
                })
              )}

              {isSending ? (
                <div
                  className="rounded-xl border border-dashed p-4 text-xs text-muted-foreground"
                  role="status"
                >
                  Searching selected documents and generating grounded answer...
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

              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <form onSubmit={handleFormSubmit} className="border-t p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span data-testid="active-scope-indicator">
                  Searching:{' '}
                  <strong className="font-medium text-foreground">{activeScopeLabel}</strong>
                </span>
                <span>Enter to send · Shift+Enter for new line</span>
              </div>

              <div className="flex items-end gap-2">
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
                  className="min-h-14 resize-none"
                />
                <Button
                  type="submit"
                  disabled={isSending || draft.trim().length === 0}
                  aria-label="Send message"
                >
                  <Send className="size-4" aria-hidden="true" />
                  <span>{isSending ? 'Sending...' : 'Send'}</span>
                </Button>
              </div>
            </form>
          </>
        )}
      </section>

      {/* Citation Source Viewer */}
      {selectedCitation ? (
        <SourceViewer
          key={selectedCitation.documentVersionId}
          citation={selectedCitation}
          onClose={() => setSelectedCitation(null)}
        />
      ) : null}
    </div>
  );
}
