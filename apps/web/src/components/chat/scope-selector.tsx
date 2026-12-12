'use client';

import type { DocumentSummary, DocumentVersion } from '@virallens/shared';
import * as React from 'react';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { normalizeScopeSelection, type ScopeState } from '@/lib/chat-scope';

interface ScopeSelectorProps {
  documents: DocumentSummary[];
  versions: DocumentVersion[];
  scope: ScopeState;
  isLoadingVersions?: boolean;
  disabled?: boolean;
  onChange: (nextScope: ScopeState) => void;
}

export function ScopeSelector({
  documents,
  versions,
  scope,
  isLoadingVersions = false,
  disabled = false,
  onChange,
}: ScopeSelectorProps) {
  const selectedDoc = scope.documentId
    ? (documents.find((doc) => doc.id === scope.documentId) ?? null)
    : null;
  const completedVersions = React.useMemo(
    () => versions.filter((version) => version.status === 'COMPLETED'),
    [versions],
  );
  const versionDisabled = disabled || !scope.documentId || isLoadingVersions;

  function handleDocumentChange(event: React.ChangeEvent<HTMLSelectElement>) {
    const nextDocId = event.target.value || null;
    onChange(normalizeScopeSelection({ documentId: nextDocId, versionId: null }));
  }

  function handleVersionChange(event: React.ChangeEvent<HTMLSelectElement>) {
    if (!scope.documentId) {
      return;
    }
    const nextVersionId = event.target.value || null;
    onChange(
      normalizeScopeSelection({
        documentId: scope.documentId,
        versionId: nextVersionId,
      }),
    );
  }

  return (
    <div
      className="grid gap-3 sm:grid-cols-2"
      data-testid="scope-selector"
      role="group"
      aria-label="Retrieval scope selector"
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="chat-scope-document" className="text-xs font-medium">
          Document scope
        </Label>
        <Select
          id="chat-scope-document"
          value={scope.documentId ?? ''}
          onChange={handleDocumentChange}
          disabled={disabled}
        >
          <option value="">All documents (latest versions)</option>
          {documents.map((doc) => (
            <option key={doc.id} value={doc.id}>
              {doc.title}
              {doc.currentVersionId ? '' : ' (processing)'}
            </option>
          ))}
        </Select>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="chat-scope-version" className="text-xs font-medium">
          Version scope
        </Label>
        <Select
          id="chat-scope-version"
          value={scope.documentId ? (scope.versionId ?? '') : ''}
          onChange={handleVersionChange}
          disabled={versionDisabled}
          aria-describedby="chat-scope-version-hint"
        >
          <option value="">
            {!scope.documentId
              ? 'Select a document first'
              : isLoadingVersions
                ? 'Loading versions...'
                : 'Latest completed version'}
          </option>
          {scope.documentId
            ? completedVersions.map((version) => {
                const isCurrent = selectedDoc?.currentVersionId === version.id;
                return (
                  <option key={version.id} value={version.id}>
                    v{version.versionNumber}
                    {isCurrent ? ' (Latest)' : ''} — {version.originalFilename}
                  </option>
                );
              })
            : null}
        </Select>
        <p id="chat-scope-version-hint" className="text-[11px] text-muted-foreground">
          {!scope.documentId
            ? 'Version selection requires a specific document.'
            : completedVersions.length === 0 && !isLoadingVersions
              ? 'No completed versions available yet for this document.'
              : 'Defaults to the latest completed version.'}
        </p>
      </div>
    </div>
  );
}
