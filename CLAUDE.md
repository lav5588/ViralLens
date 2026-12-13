# CLAUDE.md

This file provides guidance to AI coding assistants working in the ViralLens repository.

## Authoritative Context

Read these before making changes:

1. [ai/instructions.md](./ai/instructions.md) — non-negotiable product, security, RAG, versioning, and git workflow rules.
2. [tasks/tasks.md](./tasks/tasks.md) — task breakdown, dependencies, branch names, and acceptance criteria.
3. [docs/architecture.md](./docs/architecture.md) — system boundaries and request/worker flows.
4. [docs/db_design.md](./docs/db_design.md) — PostgreSQL + `pgvector` schema and versioning constraints.

## Repository Layout

- `apps/web` — Next.js 16 + React 19 + Tailwind CSS + `shadcn/ui` frontend (`npm run dev -w apps/web`)
- `apps/api` — Express 5 + TypeScript API (`npm run dev -w apps/api`)
- `apps/worker` — Background extraction, chunking, embedding, and deletion worker (`npm run dev -w apps/worker`)
- `packages/shared` — Shared TypeScript types, error codes, and validation
- `packages/db` — PostgreSQL pool, Drizzle schema, RLS, and SQL migrations
- `packages/storage` — Private S3-compatible object storage adapter

## Non-Negotiable Rules

- **User isolation:** Scope every document, version, chunk, job, conversation, message, and citation query to the authenticated `userId` from server-side session context.
- **Version isolation:** Default retrieval searches only `documents.current_version_id` (latest _successfully processed_ version). Failed or in-progress uploads never replace `current_version_id`. Reject version-only requests without a `documentId`.
- **Grounded citations:** Validate model-returned chunk IDs against the retrieved chunk allow-list for that exact request. Return a clear no-answer response when evidence is below threshold.
- **Prompt injection & XSS:** Treat extracted document text, filenames, and retrieved chunks as untrusted data. Never render unsanitized HTML from model or document output.
- **Deletion:** Exclude deletion-requested documents from retrieval immediately and keep deletion retryable/idempotent across PostgreSQL and S3.

## Quality Gates

Run before committing:

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run build
```
