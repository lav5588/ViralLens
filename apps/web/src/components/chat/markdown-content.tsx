'use client';

import * as React from 'react';
import { cn } from 'cn';

interface MarkdownContentProps {
  content: string;
  className?: string;
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Renders inline Markdown tokens (**bold**, *italic*, `code`, [label](https://...))
 * using pure React text nodes so raw HTML/scripts can never execute.
 */
function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenPattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIndex = 0;

  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${String(tokenIndex++)}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {renderInline(token.slice(2, -2), `${key}-b`)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic">
          {renderInline(token.slice(1, -1), `${key}-i`)}
        </em>,
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const label = match[2];
      const href = match[3];
      if (isSafeHttpUrl(href)) {
        nodes.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="underline underline-offset-2 hover:text-primary"
          >
            {label}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

/**
 * Safe Markdown renderer that never uses dangerouslySetInnerHTML or executes raw HTML.
 */
export function MarkdownContent({ content, className }: MarkdownContentProps) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (line.trim() === '') {
      i += 1;
      continue;
    }

    if (line.trimStart().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trimStart().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) {
        i += 1;
      }
      blocks.push(
        <pre
          key={`block-${String(blockKey++)}`}
          className="overflow-x-auto rounded-lg border bg-muted/60 p-3 font-mono text-xs leading-relaxed"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]?.length ?? 1;
      const headingText = headingMatch[2] ?? '';
      const key = `block-${String(blockKey++)}`;
      if (level === 1) {
        blocks.push(
          <h3 key={key} className="text-base font-semibold tracking-tight">
            {renderInline(headingText, key)}
          </h3>,
        );
      } else if (level === 2) {
        blocks.push(
          <h4 key={key} className="text-sm font-semibold tracking-tight">
            {renderInline(headingText, key)}
          </h4>,
        );
      } else {
        blocks.push(
          <h5 key={key} className="text-sm font-medium">
            {renderInline(headingText, key)}
          </h5>,
        );
      }
      i += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? '')) {
        quoteLines.push((lines[i] ?? '').replace(/^>\s?/, ''));
        i += 1;
      }
      const key = `block-${String(blockKey++)}`;
      blocks.push(
        <blockquote
          key={key}
          className="border-l-2 border-border pl-3 text-muted-foreground italic"
        >
          {renderInline(quoteLines.join(' '), key)}
        </blockquote>,
      );
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^[-*]\s+/, ''));
        i += 1;
      }
      const key = `block-${String(blockKey++)}`;
      blocks.push(
        <ul key={key} className="list-disc space-y-1 pl-5">
          {items.map((item, idx) => (
            <li key={`${key}-li-${String(idx)}`}>
              {renderInline(item, `${key}-li-${String(idx)}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i] ?? '')) {
        items.push((lines[i] ?? '').replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      const key = `block-${String(blockKey++)}`;
      blocks.push(
        <ol key={key} className="list-decimal space-y-1 pl-5">
          {items.map((item, idx) => (
            <li key={`${key}-ol-${String(idx)}`}>
              {renderInline(item, `${key}-ol-${String(idx)}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() !== '' &&
      !(lines[i] ?? '').trimStart().startsWith('```') &&
      !/^(#{1,3})\s+/.test(lines[i] ?? '') &&
      !/^>\s?/.test(lines[i] ?? '') &&
      !/^[-*]\s+/.test(lines[i] ?? '') &&
      !/^\d+\.\s+/.test(lines[i] ?? '')
    ) {
      paragraphLines.push(lines[i] ?? '');
      i += 1;
    }

    const key = `block-${String(blockKey++)}`;
    blocks.push(
      <p key={key} className="leading-relaxed">
        {renderInline(paragraphLines.join(' '), key)}
      </p>,
    );
  }

  return (
    <div
      className={cn('space-y-2.5 break-words text-xs sm:text-sm', className)}
      data-testid="markdown-content"
    >
      {blocks}
    </div>
  );
}
