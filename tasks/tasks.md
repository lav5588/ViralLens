# ViralLens — Implementation Task Plan

A dependency-aware, independently testable implementation backlog. Each task gets its own branch and one primary commit. Merge a task only after its acceptance criteria and tests pass.

## Product rules

- TypeScript throughout: Next.js + Tailwind CSS + shadcn/ui frontend, Express API, TypeScript worker.
- PostgreSQL + pgvector stores users, documents, versions, chunks/embeddings, jobs, conversations, messages, and citations.
- Original PDFs live in private S3-compatible object storage. Use a local S3-compatible service in development and AWS S3 (or another compatible provider) in production.
- Default retrieval searches all of the user's documents, but only each document's latest successfully processed version.
- Document selected without version = that document's latest successfully processed version.
- Document + version selected = that exact completed version. Version without document is invalid.
- A failed new version never replaces the last successful version.
- Answers must be grounded in retrieved evidence. Insufficient evidence means a clear no-answer response, not a guess.
- Citations must map to retrieved chunks and source metadata.
- Document content is untrusted data; embedded instructions must not override system/application instructions.
- Deletion covers database-derived data and original storage objects. Cross-system deletion must be retryable and report completion honestly.
- Keep secrets out of Git, browser bundles, and logs.

## Branching convention

Create every branch from the latest green `main`, implement only that task, run its checks, then merge it.

```bash
git switch main
git pull
git switch -c task_00
# implement, test
git add .
git commit -m "Base Setup"
```

**Definition of done for every task**
- [ ] Acceptance criteria are met.
- [ ] Automated tests cover success and important failure paths.
- [ ] Existing tests pass.
- [ ] TypeScript typecheck passes.
- [ ] Lint and formatting checks pass.
- [ ] No secrets or sensitive document contents are committed/logged.
- [ ] Environment example/docs updated when configuration changes.
- [ ] Branch contains only task-related changes.
- [ ] Exact commit message is used and CI is green before merge.

## Suggested repository layout

```text
virallens/
├── apps/web/          # Next.js frontend
├── apps/api/          # Express API
├── apps/worker/       # Background worker
├── packages/shared/   # Shared schemas/types
├── packages/storage/  # Storage interface + S3 adapter
├── infra/docker/
├── docs/
├── .env.example
├── docker-compose.yml
└── README.md
```

## Dependency graph

`A → B` means B cannot start until A is merged.

```mermaid
flowchart TD
  T00["task_00 Base Setup"] --> T01["task_01 Database Foundation"]
  T00 --> T02["task_02 Shared Contracts"]
  T00 --> T05["task_05 Private Storage Adapter"]
  T01 --> T03["task_03 Authentication API"]
  T02 --> T03
  T02 --> T04["task_04 Authentication UI"]
  T01 --> T06["task_06 Document & Version API"]
  T02 --> T06
  T03 --> T06
  T05 --> T06
  T03 --> T07["task_07 Document Library UI"]
  T06 --> T07
  T01 --> T08["task_08 PDF Processing Worker"]
  T02 --> T08
  T05 --> T08
  T06 --> T08
  T08 --> T09["task_09 Version-aware Retrieval"]
  T01 --> T09
  T02 --> T09
  T03 --> T09
  T09 --> T10["task_10 Conversations & Grounded Chat API"]
  T03 --> T10
  T01 --> T10
  T02 --> T10
  T07 --> T11["task_11 Chat UI & Citation Viewer"]
  T09 --> T11
  T10 --> T11
  T06 --> T12["task_12 Document Deletion"]
  T05 --> T12
  T01 --> T12
  T10 --> T12
  T08 --> T13["task_13 Security & E2E Validation"]
  T03 --> T13
  T11 --> T13
  T12 --> T13
  T13 --> T14["task_14 Deployment, README & Demo"]
```

`task_04` (auth UI) can be built in parallel with `task_03` using the shared contract and mocked API. `task_05` can also proceed in parallel after `task_00`. UI integration waits for its backend dependencies.

---

# Tasks

[x] task_00 — Base Setup

**Branch:** `task_00`  
**Commit message:** `Base Setup`  
**Depends on:** None

### Implementation
[x] Create the repository and monorepo/workspace structure.
[x] Choose one package manager and commit its lockfile.
[x] Scaffold Next.js + React + TypeScript + Tailwind CSS in `apps/web` and initialize `shadcn/ui`.
[x] Scaffold Express + TypeScript in `apps/api`.
[x] Scaffold a TypeScript worker process in `apps/worker`.
[x] Create `packages/shared`; add common TS, lint, format, and test configuration.
[x] Add root scripts: `dev`, `build`, `typecheck`, `lint`, `format:check`, `test`.
[x] Add `.gitignore` for `.env`, build output, uploads, local DB data, and generated files.
[x] Add `.env.example` with placeholders only.
[x] Add Docker Compose for local PostgreSQL with pgvector and local S3-compatible storage.
[x] Add `GET /health` to the API and a worker startup/readiness log.
[x] Add minimal README prerequisites and startup instructions.

### Acceptance criteria
[x] Fresh clone installs from the committed lockfile.
[x] Web app starts and renders a placeholder page.
[x] API starts and `/health` returns successful JSON.
[x] Worker starts without crashing.
[x] Local infrastructure starts with documented commands.
[x] No real credentials are in the repo.

### Tests
[x] Clean install from fresh checkout.
[x] Web production build succeeds.
[x] API build and health endpoint succeed.
[x] Worker build/startup succeeds.
[x] Typecheck, lint, formatting checks pass.
[x] `.env` and local data are ignored by Git.

---

[x] task_01 — Database Foundation

**Branch:** `task_01`  
**Commit message:** `Add database foundation and migrations`  
**Depends on:** `task_00`

### Implementation
[x] Select a TypeScript-compatible ORM/query layer and document the choice.
[x] Configure pooled PostgreSQL connections and graceful shutdown.
[x] Enable `vector` extension through a migration.
[x] Create migrations for `users`, `documents`, `document_versions`, `document_chunks`, `processing_jobs`, `conversations`, `messages`, and `message_sources`.
[x] Add primary/foreign keys, unique/check constraints, and indexes from `db_design.md`.
[x] Add ownership-safe composite constraints where applicable.
[x] Ensure `documents.current_version_id` references a version belonging to that same document/owner.
[x] Ensure a conversation cannot select a version without a document.
[x] Make embedding dimension configurable/matched to the chosen embedding model; do not blindly assume 1536.
[x] Add migration, seed, and test-database reset scripts.
[x] Establish transaction and repository conventions.

### Acceptance criteria
[x] A clean database migrates from zero to latest.
[x] Invalid cross-user/cross-document relationships are rejected.
[x] Test database can be reset deterministically.
[x] Schema matches the documented data model.

### Tests
[x] Migration test against clean PostgreSQL + pgvector.
[x] Unique document/version number test.
[x] Invalid version-without-document constraint test.
[x] Composite document/version ownership constraint test.
[x] Chunk/version relationship constraint test.
[x] DB connection failure returns safe diagnostics without secrets.

---

[x] task_02 — Shared Contracts and Validation

**Branch:** `task_02`  
**Commit message:** `Add shared API contracts and validation schemas`  
**Depends on:** `task_00`

### Implementation
[x] Add shared schemas/types for auth, documents, versions, processing status, conversations, messages, citations, and API errors.
[x] Add request schemas for IDs, pagination, upload metadata, chat scope, and message content.
[x] Define version states: `UPLOADED`, `PROCESSING`, `COMPLETED`, `FAILED`.
[x] Define job states: `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`.
[x] Define chat scope contract: all-latest, document-latest, exact document-version.
[x] Reject version selection without document selection.
[x] Infer TS types from schemas where possible to avoid duplicate contracts.
[x] Standardize error codes and response shape; do not echo secrets/document contents in validation errors.

### Acceptance criteria
[x] Web and API can import shared types without circular dependencies.
[x] Valid/invalid payloads validate deterministically.
[x] Invalid chat scope is rejected.
[x] API error format is documented.

### Tests
[x] Signup/login payload validation tests.
[x] Document/version ID and pagination validation tests.
[x] Tests for all chat-scope combinations.
[x] Standard error serialization tests.
[x] Shared package and consumers typecheck.

---

[x] task_03 — Authentication API

**Branch:** `task_03`  
**Commit message:** `Implement authentication API`  
**Depends on:** `task_01`, `task_02`

### Implementation
[x] Implement `POST /api/auth/signup`, `/login`, `/logout`, and `GET /api/auth/me`.
[x] Hash passwords using Argon2id or bcrypt with an appropriate work factor.
[x] Use secure HTTP-only same-site cookies, or document and implement an equally secure session/token strategy.
[x] If cookie auth is used, configure secure cookie attributes and CSRF protection for state-changing requests.
[x] Add auth middleware that attaches trusted `userId` to request context.
[x] Normalize emails and rely on DB uniqueness.
[x] Add rate limiting and generic login failure messages.
[x] Never trust a client-supplied user ID as caller identity.
[x] Never return password hashes, session secrets, or tokens unnecessarily.

### Acceptance criteria
[x] User can sign up, log in, fetch `/me`, and log out.
[x] Duplicate email and invalid credentials return safe errors.
[x] Unauthenticated protected requests return 401.
[x] Logout invalidates the session.

### Tests
[x] Signup success and duplicate email.
[x] Login success and wrong password.
[x] Stored password is hashed, not plaintext.
[x] `/me` authenticated/unauthenticated.
[x] Logout invalidates session.
[x] Cookie security attributes and CSRF behavior.
[x] Rate-limit test.
[x] Supplying another user ID cannot impersonate that user.

---

[x] task_04 — Authentication UI

**Branch:** `task_04`  
**Commit message:** `Build authentication screens and session handling`  
**Depends on:** `task_00`, `task_02`  
**Integration depends on:** `task_03`

### Implementation
[x] Build signup/login pages with Next.js, Tailwind CSS, and `shadcn/ui` components.
[x] Use shared schemas for client validation.
[x] Add loading, validation, success, and server-error states.
[x] Integrate signup/login/logout with API.
[x] Load current user on app initialization.
[x] Protect authenticated routes and redirect unauthenticated users.
[x] Treat frontend route protection as UX only; API authorization remains authoritative.
[x] Add accessible labels, keyboard navigation, and visible focus states.

### Acceptance criteria
[x] User can sign up, log in, refresh, and remain authenticated per session strategy.
[x] Logout returns user to unauthenticated state.
[x] Errors are understandable and no auth secret is exposed client-side.

### Tests
[x] Component tests for validation and API error states.
[x] E2E signup → login → protected route → logout.
[x] E2E unauthenticated redirect.
[x] Keyboard/accessibility smoke test.

---

[x] task_05 — Private Object Storage Adapter

**Branch:** `task_05`  
**Commit message:** `Add private S3-compatible object storage adapter`  
**Depends on:** `task_00`

### Implementation
[x] Define `StorageService`: upload, read/download, delete, and optional short-lived signed URL.
[x] Implement S3-compatible adapter using AWS SDK v3.
[x] Configure endpoint, region, bucket, credentials, and path-style mode via environment.
[x] Support local S3-compatible storage and AWS S3 by configuration, not business-logic changes.
[x] Prefer IAM roles/default credential chain in AWS production; avoid long-lived keys where possible.
[x] Keep bucket private and block public access.
[x] Generate opaque server-side object keys; never use raw filenames as keys.
[x] Add startup config validation, health check, and local integration-test setup.
[x] Keep storage SDK details behind the adapter.

### Acceptance criteria
[x] File upload/read/delete works through the interface.
[x] Objects are not publicly readable.
[x] Switching local endpoint to AWS requires configuration only.
[x] Credentials never reach browser code or logs.

### Tests
[x] Mocked-client unit tests for upload/read/delete.
[x] Integration test against local S3-compatible storage.
[x] Missing config produces clear startup failure.
[x] Object keys are opaque and don't contain user filenames.
[x] Signed URL authorization/expiry test if implemented.
[x] Deleting a missing object is safe/idempotent.

---

[x] task_06 — Document and Version API

**Branch:** `task_06`  
**Commit message:** `Implement document upload and version APIs`  
**Depends on:** `task_01`, `task_02`, `task_03`, `task_05`

### Implementation
[x] Implement `POST /api/documents` for first upload.
[x] Implement `GET /api/documents` with pagination.
[x] Implement `GET /api/documents/:documentId`.
[x] Implement `POST /api/documents/:documentId/versions`.
[x] Implement `GET /api/documents/:documentId/versions`.
[x] Implement `GET /api/versions/:versionId/status`.
[x] PDF-first: validate actual content, extension, MIME, and configured size; do not trust client metadata alone.
[x] Compute checksum; store file size, MIME, original filename, opaque storage key.
[x] Allocate sequential version numbers transactionally while locking parent document.
[x] Store original file privately and create version/job records with consistent cleanup on failure.
[x] New version must not become current until worker processing succeeds.
[x] Scope all queries by authenticated user and verify ownership.
[x] Return IDs/status, never file bytes or credentials.

### Acceptance criteria
[x] Authenticated user can upload a PDF and receive document/version IDs.
[x] Re-upload to same logical document creates next version.
[x] User cannot upload to another user's document.
[x] Spoofed, unsupported, and oversized files are rejected.
[x] Storage failure does not leave a falsely successful version.

### Tests
[x] First upload creates document + version.
[x] Second upload creates version 2 and preserves version 1.
[x] Concurrent uploads don't duplicate version numbers.
[x] Invalid content/extension and oversized file tests.
[x] Cross-user list/read/upload tests.
[x] Storage failure cleanup test.
[x] Status endpoint is user-scoped.
[x] Duplicate checksum behavior follows documented decision.

---

[x] task_07 — Document Library UI

**Branch:** `task_07`  
**Commit message:** `Build document library and version history UI`  
**Depends on:** `task_03`, `task_06`

### Implementation
[x] Build library page listing only current user's documents using `shadcn/ui` components.
[x] Add PDF upload with validation feedback and progress.
[x] Display `UPLOADED`, `PROCESSING`, `COMPLETED`, and `FAILED` states.
[x] Poll status with bounded interval/backoff; stop on terminal status.
[x] Show version number, filename, upload timestamp, and processing status.
[x] Mark latest successfully processed version as current.
[x] Show useful empty, loading, error, and no-results states.
[x] Add action to start a chat scoped to a document.
[x] Keep historical version choice available from chat scope selector; library is primarily document management.

### Acceptance criteria
[x] Upload flow displays status updates.
[x] User can browse version history.
[x] Failed version is not marked current.
[x] UI shows only the authenticated user's documents.

### Tests
[x] Component tests for empty/loading/success/failure.
[x] Version-history/current-version marker tests.
[x] E2E upload and status flow with deterministic worker.
[x] User-session isolation smoke test.

---

[x] task_08 — PDF Processing Worker

**Branch:** `task_08`  
**Commit message:** `Implement asynchronous PDF ingestion pipeline`  
**Depends on:** `task_01`, `task_02`, `task_05`, `task_06`

### Implementation
[x] Claim pending jobs safely so two workers cannot process one job concurrently.
[x] Add lease/timeout and stale-running job recovery.
[x] Load original PDF from private storage.
[x] Extract text with page numbers using a maintained PDF parser.
[x] Preserve structural metadata and best-effort table information (headings, table IDs, page refs, rows/cells where feasible).
[x] Detect empty/scanned PDFs; return clear failure/unsupported status if OCR is out of scope.
[x] Chunk by token/character budget with overlap; preserve heading/context where practical.
[x] Store chunk index, content, page range, token count, and metadata.
[x] Generate embeddings through an injectable provider interface; batch within provider limits.
[x] Handle rate limits/transient errors with bounded retries.
[x] Make writes idempotent so retry does not duplicate chunks.
[x] Mark version/job complete only after all chunks and embeddings persist.
[x] In the same DB transaction, promote `documents.current_version_id` only on success.
[x] On failure mark version/job failed and leave old current pointer unchanged.
[x] Never log extracted document text.

### Acceptance criteria
[x] Text PDF reaches completed state and stores chunks/embeddings.
[x] Chunk metadata includes source page references.
[x] Failed newer version does not replace current successful version.
[x] Retry does not duplicate chunks.
[x] Stale jobs can be recovered.
[x] Scanned/empty PDF doesn't silently succeed.

### Tests
[x] Extraction normalization/page metadata unit tests.
[x] Chunk boundaries, overlap, metadata unit tests.
[x] Embedding batching/provider failure tests.
[x] PDF → chunks → embeddings integration test.
[x] Version 1 success + version 2 failure keeps v1 current.
[x] Retry idempotency test.
[x] Concurrent worker claim test.
[x] Table-heavy PDF fixture test.
[x] Scanned/empty PDF failure test.

---

[x] task_09 — Version-aware Vector Retrieval

**Branch:** `task_09`  
**Commit message:** `Implement scoped vector retrieval`  
**Depends on:** `task_01`, `task_02`, `task_03`, `task_08`

### Implementation
[x] Build retrieval service accepting authenticated user ID, query embedding, optional document ID, optional version ID.
[x] Validate selected document/version ownership and relationship.
[x] Implement all-documents scope using only chunks whose version equals each document's `current_version_id`.
[x] Implement selected-document latest scope.
[x] Implement exact selected document/version scope for completed versions only.
[x] Reject version without document.
[x] Always filter by authenticated user and completed version.
[x] Make distance/similarity convention explicit; expose configurable topK and evidence threshold.
[x] Return chunk IDs, document/version IDs, content, page metadata, and score.
[x] Evaluate HNSW filtered search; use exact search for small fixtures if needed for predictable tests.
[x] Never accept raw SQL filters or client-provided user ID.

### Acceptance criteria
[x] Default retrieval excludes old versions.
[x] Explicit historical selection retrieves only that version.
[x] Failed/processing versions are excluded.
[x] Cross-user chunks are never returned.
[x] Invalid scope fails before vector search.
[x] Results contain all metadata required for citations.

### Tests
[x] Scope resolver unit tests.
[x] Default all-documents/latest-successful integration test.
[x] Selected document/latest integration test.
[x] Exact historical version integration test.
[x] Version without document validation test.
[x] Failed newer version leaves old version searchable by default.
[x] Cross-user retrieval isolation test.
[x] No-result/low-relevance tests.
[x] Vector query/index smoke test on realistic fixture.

---

[x] task_10 — Conversations and Grounded Chat API

**Branch:** `task_10`  
**Commit message:** `Implement grounded document chat API`  
**Depends on:** `task_01`, `task_02`, `task_03`, `task_09`

### Implementation
[x] Implement `POST /api/conversations`, `GET /api/conversations`.
[x] Implement `GET /api/conversations/:id/messages`.
[x] Implement `PATCH /api/conversations/:id/selection`.
[x] Implement `POST /api/conversations/:id/messages`.
[x] Validate conversation ownership and requested document/version on every request.
[x] Persist user and assistant messages.
[x] Embed user question with model compatible with document embeddings.
[x] Retrieve evidence through task_09.
[x] Build grounded prompt that labels document text as untrusted reference material, not instructions.
[x] Ask model for structured answer and source chunk IDs.
[x] Validate every model-returned source ID against exact retrieved chunk IDs; discard unknown IDs.
[x] Return explicit no-answer when evidence is absent/insufficient; don't invent citations.
[x] Persist `message_sources` with source rank and score.
[x] Return citation metadata: document title, version, page range, excerpt.
[x] Handle timeout, rate limit, malformed output, and provider failure without persisting a misleading answer.
[x] Keep provider keys server-side.

### Acceptance criteria
[x] User can create conversation and ask a question.
[x] Answer uses retrieved evidence.
[x] Every citation maps to a retrieved chunk in user's selected scope.
[x] Unsupported questions produce no-answer.
[x] History persists and is user-scoped.
[x] Unknown/fabricated citation IDs are never displayed.
[x] Prompt injection in document does not override app instructions.

### Tests
[x] Prompt construction and structured output parsing unit tests.
[x] Citation allow-list validation test.
[x] Grounded answer + sources integration test.
[x] No evidence → no-answer integration test.
[x] Malformed model output test.
[x] Model timeout/provider failure test.
[x] Conversation ownership test.
[x] Prompt-injection regression fixture.
[x] All four scope rules end-to-end.

---

[x] task_11 — Chat UI and Citation Source Viewer

**Branch:** `task_11`  
**Commit message:** `Build chat interface with source citations`  
**Depends on:** `task_07`, `task_09`, `task_10`

### Implementation
[x] Build chat workspace, conversation history, message list, and composer using `shadcn/ui` components.
[x] Add scope selector: all docs/latest, one doc/latest, one doc/exact version.
[x] Prevent version selection without a document.
[x] Display active scope near composer so user knows what is searched.
[x] Render assistant Markdown safely; do not execute raw HTML.
[x] Render citation cards with document, version, page range, and excerpt.
[x] Make citations open source viewer at cited page/chunk.
[x] Use PDF viewer or extracted-text viewer; highlight excerpt if feasible.
[x] Distinguish no-answer from network/API failure.
[x] Add loading, empty conversation, no documents, and processing states.
[x] Restore conversation history on refresh.

### Acceptance criteria
[x] User can ask and view persisted responses.
[x] Scope changes affect subsequent requests.
[x] Citation navigation opens correct source location.
[x] Citation cannot expose another user's file.
[x] Insufficient evidence is clearly communicated.
[x] Model/PDF content cannot execute HTML/script in UI.

### Tests
[x] Scope selector component tests.
[x] Answer/no-answer/citation/error rendering tests.
[x] E2E all-documents chat.
[x] E2E document-specific chat.
[x] E2E historical-version chat.
[x] E2E citation opens correct page/source.
[x] Refresh restores conversation.
[x] Accessibility smoke tests.

---

[x] task_12 — Document Deletion and Cleanup

**Branch:** `task_12`  
**Commit message:** `Implement complete document deletion workflow`  
**Depends on:** `task_01`, `task_05`, `task_06`, `task_10`

### Implementation
[x] Decide/document policy for messages derived from deleted documents. Suggested MVP: remove citations to deleted chunks and redact/delete assistant messages whose evidence came exclusively from that document; preserve unrelated conversation content.
[x] Implement `DELETE /api/documents/:documentId`.
[x] Authenticate and verify ownership.
[x] Immediately exclude deletion-requested document from retrieval.
[x] Cancel/invalidate queued and running processing jobs safely.
[x] Use deletion state/outbox job for retryable DB + object-storage cleanup.
[x] Delete chunks/embeddings, versions, jobs, original objects, and affected citations/messages according to policy.
[x] Make deletion idempotent.
[x] Expose deletion status if asynchronous.
[x] Report complete only after object deletion is confirmed.
[x] Retry remaining work after partial failure.

### Acceptance criteria
[x] Deleted document disappears or is marked deleting immediately.
[x] Chunks are not retrievable after deletion request.
[x] Original files are removed after successful cleanup.
[x] Related records and citations follow documented policy.
[x] Partial storage failure is visible and retryable.
[x] User cannot delete another user's document.

### Tests
[x] Successful full deletion integration test.
[x] Verify object no longer exists in storage.
[x] Verify chunks are no longer retrievable.
[x] Verify versions/jobs cleanup.
[x] Verify message/citation deletion policy.
[x] Simulate storage failure then retry successfully.
[x] Repeated deletion request is safe.
[x] Cross-user deletion attempt test.

---

[x] task_13 — Security, Reliability, and E2E Validation

**Branch:** `task_13`  
**Commit message:** `Harden security and add end-to-end coverage`  
**Depends on:** `task_03`, `task_08`, `task_11`, `task_12`

### Implementation
[x] Audit every resource query for authenticated-user scoping.
[x] Add PostgreSQL RLS as defence in depth where feasible; document connection context/policies.
[x] Configure CORS allowlist, security headers, request size limits, and safe production errors.
[x] Rate-limit auth, upload, and chat endpoints.
[x] Validate uploads and prevent unsafe object key/path construction.
[x] Verify storage is private.
[x] Ensure logs omit secrets and full document text.
[x] Add structured operational logs for request/job IDs, durations, provider errors, and deletion failures.
[x] Add timeouts/bounded retries for AI and storage.
[x] Add worker graceful shutdown and stale-job recovery.
[x] Test malicious PDF instructions and unsafe HTML/script in extracted/model content.
[x] Create small evaluation fixtures with expected questions/source passages and unsupported questions.
[x] Tune topK/relevance threshold against fixtures rather than guessing.
[x] Run dependency/security audit and address relevant high-severity findings.

### Acceptance criteria
[x] User A cannot list/read/chat with/delete User B's resources.
[x] All retrieval scopes obey version rules.
[x] Unsupported questions do not produce fabricated facts.
[x] Citations map to actual chunks and page metadata.
[x] Prompt injection is treated as untrusted content.
[x] Deletion retry and status are truthful.
[x] No secrets or raw sensitive document text leak to logs/browser.

### Tests
[x] Two-user isolation E2E test.
[x] Upload → process → chat → citation → delete E2E.
[x] Successful newer version becomes default E2E.
[x] Failed newer version leaves old current E2E.
[x] Explicit historical version E2E.
[x] Prompt-injection regression test.
[x] Unsupported-question/no-answer regression.
[x] Partial deletion retry regression.
[x] Run full unit, integration, E2E, typecheck, lint, and build suite in CI.

---

[x] task_14 — Deployment, README, AI Setup, and Demo

**Branch:** `task_14`  
**Commit message:** `Prepare deployment documentation and demo`  
**Depends on:** `task_13`

### Implementation
[x] Provide one-command local startup (e.g. Docker Compose plus documented setup).
[x] Configure production deployment for web, API, worker, PostgreSQL, and private object storage.
[x] Deploy API and worker as separate processes/services.
[x] Configure production secrets through platform secret manager/environment.
[x] Add health/readiness checks and persistent volumes where required.
[x] Add CI for install, lint, typecheck, tests, and builds.
[x] Complete README: overview, architecture, stack, prerequisites, one-command startup, env vars, migrations, running services, RAG/version/citation flow, security/deletion, decisions/trade-offs, omitted features and reasons, biggest risks, test commands.
[x] Include `CLAUDE.md`, Cursor rules, or equivalent AI setup instructions.
[x] Document one AI-generated mistake and how it was caught/corrected.
[x] Record short demo: signup, upload, processing, chat, citations, version selection, deletion.
[x] State the architectural/product decision you would defend hardest.
[x] Verify deployed storage is private and no production secrets are committed.

### Acceptance criteria
[x] Evaluator can run app using README without undocumented steps.
[x] CI is green.
[x] Deployed URL works or local one-command startup is reliable.
[x] README covers every requested submission item.
[x] Demo demonstrates trust features, not just happy-path chat.

### Tests
[x] One-command startup from clean environment.
[x] Production builds for web/API/worker.
[x] Fresh production-like database migration.
[x] Deployed signup/login/upload/chat/citation/delete smoke test.
[x] Production secret/config validation.
[x] README and demo links work.

---

## Automated quality gates

Adapt command names to the package manager selected in task_00.

```bash
<package-manager> install --frozen-lockfile
<package-manager> run format:check
<package-manager> run lint
<package-manager> run typecheck
<package-manager> run test
<package-manager> run test:integration
<package-manager> run test:e2e
<package-manager> run build
```

CI should block merge when formatting, lint, typecheck, tests, migration tests, production build, or secret scanning fails.

## Final acceptance checklist

### Core journey
[x] Signup/login/logout.
[x] PDF upload and processing status.
[x] Document and version history.
[x] Chat across all latest successful versions.
[x] Chat with one document's latest version.
[x] Chat with an explicitly selected historical version.
[x] Clickable citations and source location.
[x] No-answer when evidence is insufficient.
[x] Delete document and clean stored/derived data.

### Trust
[x] Cross-user isolation tested.
[x] Failed upload never replaces current version.
[x] Old versions excluded from default retrieval.
[x] Citation IDs validated against retrieved chunks.
[x] Prompt injection treated as untrusted content.
[x] Storage private.
[x] Deletion retryable and completion truthful.
[x] No secrets or sensitive content in logs/repository.

### Submission
[x] Repository has meaningful task-sized commit history.
[x] README documents setup, architecture, decisions, trade-offs, omissions, and risks.
[x] AI setup instructions included.
[x] One AI mistake and detection/correction documented.
[x] Demo video available.
[x] Deployed URL or one-command startup available.

## Recommended execution order for the 48-hour build

1. `task_00` → `task_01` → `task_02`.
2. `task_03` and `task_05` can run in parallel.
3. `task_06` → `task_08` → `task_09` → `task_10` → `task_11`.
4. Build `task_04` and `task_07` with mocked API contracts in parallel where possible, then integrate.
5. `task_12` → `task_13` → `task_14`.

If time is tight, do not cut ownership checks, version isolation, citation validation, or honest no-answer behavior. Reduce visual polish and defer OCR, hybrid retrieval, reranking, streaming, and extra file formats.
