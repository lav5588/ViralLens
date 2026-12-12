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

## [ ] task_00 — Base Setup

**Branch:** `task_00`  
**Commit message:** `Base Setup`  
**Depends on:** None

### Implementation
- [ ] Create the repository and monorepo/workspace structure.
- [ ] Choose one package manager and commit its lockfile.
- [ ] Scaffold Next.js + React + TypeScript + Tailwind CSS in `apps/web` and initialize `shadcn/ui`.
- [ ] Scaffold Express + TypeScript in `apps/api`.
- [ ] Scaffold a TypeScript worker process in `apps/worker`.
- [ ] Create `packages/shared`; add common TS, lint, format, and test configuration.
- [ ] Add root scripts: `dev`, `build`, `typecheck`, `lint`, `format:check`, `test`.
- [ ] Add `.gitignore` for `.env`, build output, uploads, local DB data, and generated files.
- [ ] Add `.env.example` with placeholders only.
- [ ] Add Docker Compose for local PostgreSQL with pgvector and local S3-compatible storage.
- [ ] Add `GET /health` to the API and a worker startup/readiness log.
- [ ] Add minimal README prerequisites and startup instructions.

### Acceptance criteria
- [ ] Fresh clone installs from the committed lockfile.
- [ ] Web app starts and renders a placeholder page.
- [ ] API starts and `/health` returns successful JSON.
- [ ] Worker starts without crashing.
- [ ] Local infrastructure starts with documented commands.
- [ ] No real credentials are in the repo.

### Tests
- [ ] Clean install from fresh checkout.
- [ ] Web production build succeeds.
- [ ] API build and health endpoint succeed.
- [ ] Worker build/startup succeeds.
- [ ] Typecheck, lint, formatting checks pass.
- [ ] `.env` and local data are ignored by Git.

---

## [ ] task_01 — Database Foundation

**Branch:** `task_01`  
**Commit message:** `Add database foundation and migrations`  
**Depends on:** `task_00`

### Implementation
- [ ] Select a TypeScript-compatible ORM/query layer and document the choice.
- [ ] Configure pooled PostgreSQL connections and graceful shutdown.
- [ ] Enable `vector` extension through a migration.
- [ ] Create migrations for `users`, `documents`, `document_versions`, `document_chunks`, `processing_jobs`, `conversations`, `messages`, and `message_sources`.
- [ ] Add primary/foreign keys, unique/check constraints, and indexes from `db_design.md`.
- [ ] Add ownership-safe composite constraints where applicable.
- [ ] Ensure `documents.current_version_id` references a version belonging to that same document/owner.
- [ ] Ensure a conversation cannot select a version without a document.
- [ ] Make embedding dimension configurable/matched to the chosen embedding model; do not blindly assume 1536.
- [ ] Add migration, seed, and test-database reset scripts.
- [ ] Establish transaction and repository conventions.

### Acceptance criteria
- [ ] A clean database migrates from zero to latest.
- [ ] Invalid cross-user/cross-document relationships are rejected.
- [ ] Test database can be reset deterministically.
- [ ] Schema matches the documented data model.

### Tests
- [ ] Migration test against clean PostgreSQL + pgvector.
- [ ] Unique document/version number test.
- [ ] Invalid version-without-document constraint test.
- [ ] Composite document/version ownership constraint test.
- [ ] Chunk/version relationship constraint test.
- [ ] DB connection failure returns safe diagnostics without secrets.

---

## [ ] task_02 — Shared Contracts and Validation

**Branch:** `task_02`  
**Commit message:** `Add shared API contracts and validation schemas`  
**Depends on:** `task_00`

### Implementation
- [ ] Add shared schemas/types for auth, documents, versions, processing status, conversations, messages, citations, and API errors.
- [ ] Add request schemas for IDs, pagination, upload metadata, chat scope, and message content.
- [ ] Define version states: `UPLOADED`, `PROCESSING`, `COMPLETED`, `FAILED`.
- [ ] Define job states: `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`.
- [ ] Define chat scope contract: all-latest, document-latest, exact document-version.
- [ ] Reject version selection without document selection.
- [ ] Infer TS types from schemas where possible to avoid duplicate contracts.
- [ ] Standardize error codes and response shape; do not echo secrets/document contents in validation errors.

### Acceptance criteria
- [ ] Web and API can import shared types without circular dependencies.
- [ ] Valid/invalid payloads validate deterministically.
- [ ] Invalid chat scope is rejected.
- [ ] API error format is documented.

### Tests
- [ ] Signup/login payload validation tests.
- [ ] Document/version ID and pagination validation tests.
- [ ] Tests for all chat-scope combinations.
- [ ] Standard error serialization tests.
- [ ] Shared package and consumers typecheck.

---

## [ ] task_03 — Authentication API

**Branch:** `task_03`  
**Commit message:** `Implement authentication API`  
**Depends on:** `task_01`, `task_02`

### Implementation
- [ ] Implement `POST /api/auth/signup`, `/login`, `/logout`, and `GET /api/auth/me`.
- [ ] Hash passwords using Argon2id or bcrypt with an appropriate work factor.
- [ ] Use secure HTTP-only same-site cookies, or document and implement an equally secure session/token strategy.
- [ ] If cookie auth is used, configure secure cookie attributes and CSRF protection for state-changing requests.
- [ ] Add auth middleware that attaches trusted `userId` to request context.
- [ ] Normalize emails and rely on DB uniqueness.
- [ ] Add rate limiting and generic login failure messages.
- [ ] Never trust a client-supplied user ID as caller identity.
- [ ] Never return password hashes, session secrets, or tokens unnecessarily.

### Acceptance criteria
- [ ] User can sign up, log in, fetch `/me`, and log out.
- [ ] Duplicate email and invalid credentials return safe errors.
- [ ] Unauthenticated protected requests return 401.
- [ ] Logout invalidates the session.

### Tests
- [ ] Signup success and duplicate email.
- [ ] Login success and wrong password.
- [ ] Stored password is hashed, not plaintext.
- [ ] `/me` authenticated/unauthenticated.
- [ ] Logout invalidates session.
- [ ] Cookie security attributes and CSRF behavior.
- [ ] Rate-limit test.
- [ ] Supplying another user ID cannot impersonate that user.

---

## [ ] task_04 — Authentication UI

**Branch:** `task_04`  
**Commit message:** `Build authentication screens and session handling`  
**Depends on:** `task_00`, `task_02`  
**Integration depends on:** `task_03`

### Implementation
- [ ] Build signup/login pages with Next.js, Tailwind CSS, and `shadcn/ui` components.
- [ ] Use shared schemas for client validation.
- [ ] Add loading, validation, success, and server-error states.
- [ ] Integrate signup/login/logout with API.
- [ ] Load current user on app initialization.
- [ ] Protect authenticated routes and redirect unauthenticated users.
- [ ] Treat frontend route protection as UX only; API authorization remains authoritative.
- [ ] Add accessible labels, keyboard navigation, and visible focus states.

### Acceptance criteria
- [ ] User can sign up, log in, refresh, and remain authenticated per session strategy.
- [ ] Logout returns user to unauthenticated state.
- [ ] Errors are understandable and no auth secret is exposed client-side.

### Tests
- [ ] Component tests for validation and API error states.
- [ ] E2E signup → login → protected route → logout.
- [ ] E2E unauthenticated redirect.
- [ ] Keyboard/accessibility smoke test.

---

## [ ] task_05 — Private Object Storage Adapter

**Branch:** `task_05`  
**Commit message:** `Add private S3-compatible object storage adapter`  
**Depends on:** `task_00`

### Implementation
- [ ] Define `StorageService`: upload, read/download, delete, and optional short-lived signed URL.
- [ ] Implement S3-compatible adapter using AWS SDK v3.
- [ ] Configure endpoint, region, bucket, credentials, and path-style mode via environment.
- [ ] Support local S3-compatible storage and AWS S3 by configuration, not business-logic changes.
- [ ] Prefer IAM roles/default credential chain in AWS production; avoid long-lived keys where possible.
- [ ] Keep bucket private and block public access.
- [ ] Generate opaque server-side object keys; never use raw filenames as keys.
- [ ] Add startup config validation, health check, and local integration-test setup.
- [ ] Keep storage SDK details behind the adapter.

### Acceptance criteria
- [ ] File upload/read/delete works through the interface.
- [ ] Objects are not publicly readable.
- [ ] Switching local endpoint to AWS requires configuration only.
- [ ] Credentials never reach browser code or logs.

### Tests
- [ ] Mocked-client unit tests for upload/read/delete.
- [ ] Integration test against local S3-compatible storage.
- [ ] Missing config produces clear startup failure.
- [ ] Object keys are opaque and don't contain user filenames.
- [ ] Signed URL authorization/expiry test if implemented.
- [ ] Deleting a missing object is safe/idempotent.

---

## [ ] task_06 — Document and Version API

**Branch:** `task_06`  
**Commit message:** `Implement document upload and version APIs`  
**Depends on:** `task_01`, `task_02`, `task_03`, `task_05`

### Implementation
- [ ] Implement `POST /api/documents` for first upload.
- [ ] Implement `GET /api/documents` with pagination.
- [ ] Implement `GET /api/documents/:documentId`.
- [ ] Implement `POST /api/documents/:documentId/versions`.
- [ ] Implement `GET /api/documents/:documentId/versions`.
- [ ] Implement `GET /api/versions/:versionId/status`.
- [ ] PDF-first: validate actual content, extension, MIME, and configured size; do not trust client metadata alone.
- [ ] Compute checksum; store file size, MIME, original filename, opaque storage key.
- [ ] Allocate sequential version numbers transactionally while locking parent document.
- [ ] Store original file privately and create version/job records with consistent cleanup on failure.
- [ ] New version must not become current until worker processing succeeds.
- [ ] Scope all queries by authenticated user and verify ownership.
- [ ] Return IDs/status, never file bytes or credentials.

### Acceptance criteria
- [ ] Authenticated user can upload a PDF and receive document/version IDs.
- [ ] Re-upload to same logical document creates next version.
- [ ] User cannot upload to another user's document.
- [ ] Spoofed, unsupported, and oversized files are rejected.
- [ ] Storage failure does not leave a falsely successful version.

### Tests
- [ ] First upload creates document + version.
- [ ] Second upload creates version 2 and preserves version 1.
- [ ] Concurrent uploads don't duplicate version numbers.
- [ ] Invalid content/extension and oversized file tests.
- [ ] Cross-user list/read/upload tests.
- [ ] Storage failure cleanup test.
- [ ] Status endpoint is user-scoped.
- [ ] Duplicate checksum behavior follows documented decision.

---

## [ ] task_07 — Document Library UI

**Branch:** `task_07`  
**Commit message:** `Build document library and version history UI`  
**Depends on:** `task_03`, `task_06`

### Implementation
- [ ] Build library page listing only current user's documents using `shadcn/ui` components.
- [ ] Add PDF upload with validation feedback and progress.
- [ ] Display `UPLOADED`, `PROCESSING`, `COMPLETED`, and `FAILED` states.
- [ ] Poll status with bounded interval/backoff; stop on terminal status.
- [ ] Show version number, filename, upload timestamp, and processing status.
- [ ] Mark latest successfully processed version as current.
- [ ] Show useful empty, loading, error, and no-results states.
- [ ] Add action to start a chat scoped to a document.
- [ ] Keep historical version choice available from chat scope selector; library is primarily document management.

### Acceptance criteria
- [ ] Upload flow displays status updates.
- [ ] User can browse version history.
- [ ] Failed version is not marked current.
- [ ] UI shows only the authenticated user's documents.

### Tests
- [ ] Component tests for empty/loading/success/failure.
- [ ] Version-history/current-version marker tests.
- [ ] E2E upload and status flow with deterministic worker.
- [ ] User-session isolation smoke test.

---

## [ ] task_08 — PDF Processing Worker

**Branch:** `task_08`  
**Commit message:** `Implement asynchronous PDF ingestion pipeline`  
**Depends on:** `task_01`, `task_02`, `task_05`, `task_06`

### Implementation
- [ ] Claim pending jobs safely so two workers cannot process one job concurrently.
- [ ] Add lease/timeout and stale-running job recovery.
- [ ] Load original PDF from private storage.
- [ ] Extract text with page numbers using a maintained PDF parser.
- [ ] Preserve structural metadata and best-effort table information (headings, table IDs, page refs, rows/cells where feasible).
- [ ] Detect empty/scanned PDFs; return clear failure/unsupported status if OCR is out of scope.
- [ ] Chunk by token/character budget with overlap; preserve heading/context where practical.
- [ ] Store chunk index, content, page range, token count, and metadata.
- [ ] Generate embeddings through an injectable provider interface; batch within provider limits.
- [ ] Handle rate limits/transient errors with bounded retries.
- [ ] Make writes idempotent so retry does not duplicate chunks.
- [ ] Mark version/job complete only after all chunks and embeddings persist.
- [ ] In the same DB transaction, promote `documents.current_version_id` only on success.
- [ ] On failure mark version/job failed and leave old current pointer unchanged.
- [ ] Never log extracted document text.

### Acceptance criteria
- [ ] Text PDF reaches completed state and stores chunks/embeddings.
- [ ] Chunk metadata includes source page references.
- [ ] Failed newer version does not replace current successful version.
- [ ] Retry does not duplicate chunks.
- [ ] Stale jobs can be recovered.
- [ ] Scanned/empty PDF doesn't silently succeed.

### Tests
- [ ] Extraction normalization/page metadata unit tests.
- [ ] Chunk boundaries, overlap, metadata unit tests.
- [ ] Embedding batching/provider failure tests.
- [ ] PDF → chunks → embeddings integration test.
- [ ] Version 1 success + version 2 failure keeps v1 current.
- [ ] Retry idempotency test.
- [ ] Concurrent worker claim test.
- [ ] Table-heavy PDF fixture test.
- [ ] Scanned/empty PDF failure test.

---

## [ ] task_09 — Version-aware Vector Retrieval

**Branch:** `task_09`  
**Commit message:** `Implement scoped vector retrieval`  
**Depends on:** `task_01`, `task_02`, `task_03`, `task_08`

### Implementation
- [ ] Build retrieval service accepting authenticated user ID, query embedding, optional document ID, optional version ID.
- [ ] Validate selected document/version ownership and relationship.
- [ ] Implement all-documents scope using only chunks whose version equals each document's `current_version_id`.
- [ ] Implement selected-document latest scope.
- [ ] Implement exact selected document/version scope for completed versions only.
- [ ] Reject version without document.
- [ ] Always filter by authenticated user and completed version.
- [ ] Make distance/similarity convention explicit; expose configurable topK and evidence threshold.
- [ ] Return chunk IDs, document/version IDs, content, page metadata, and score.
- [ ] Evaluate HNSW filtered search; use exact search for small fixtures if needed for predictable tests.
- [ ] Never accept raw SQL filters or client-provided user ID.

### Acceptance criteria
- [ ] Default retrieval excludes old versions.
- [ ] Explicit historical selection retrieves only that version.
- [ ] Failed/processing versions are excluded.
- [ ] Cross-user chunks are never returned.
- [ ] Invalid scope fails before vector search.
- [ ] Results contain all metadata required for citations.

### Tests
- [ ] Scope resolver unit tests.
- [ ] Default all-documents/latest-successful integration test.
- [ ] Selected document/latest integration test.
- [ ] Exact historical version integration test.
- [ ] Version without document validation test.
- [ ] Failed newer version leaves old version searchable by default.
- [ ] Cross-user retrieval isolation test.
- [ ] No-result/low-relevance tests.
- [ ] Vector query/index smoke test on realistic fixture.

---

## [ ] task_10 — Conversations and Grounded Chat API

**Branch:** `task_10`  
**Commit message:** `Implement grounded document chat API`  
**Depends on:** `task_01`, `task_02`, `task_03`, `task_09`

### Implementation
- [ ] Implement `POST /api/conversations`, `GET /api/conversations`.
- [ ] Implement `GET /api/conversations/:id/messages`.
- [ ] Implement `PATCH /api/conversations/:id/selection`.
- [ ] Implement `POST /api/conversations/:id/messages`.
- [ ] Validate conversation ownership and requested document/version on every request.
- [ ] Persist user and assistant messages.
- [ ] Embed user question with model compatible with document embeddings.
- [ ] Retrieve evidence through task_09.
- [ ] Build grounded prompt that labels document text as untrusted reference material, not instructions.
- [ ] Ask model for structured answer and source chunk IDs.
- [ ] Validate every model-returned source ID against exact retrieved chunk IDs; discard unknown IDs.
- [ ] Return explicit no-answer when evidence is absent/insufficient; don't invent citations.
- [ ] Persist `message_sources` with source rank and score.
- [ ] Return citation metadata: document title, version, page range, excerpt.
- [ ] Handle timeout, rate limit, malformed output, and provider failure without persisting a misleading answer.
- [ ] Keep provider keys server-side.

### Acceptance criteria
- [ ] User can create conversation and ask a question.
- [ ] Answer uses retrieved evidence.
- [ ] Every citation maps to a retrieved chunk in user's selected scope.
- [ ] Unsupported questions produce no-answer.
- [ ] History persists and is user-scoped.
- [ ] Unknown/fabricated citation IDs are never displayed.
- [ ] Prompt injection in document does not override app instructions.

### Tests
- [ ] Prompt construction and structured output parsing unit tests.
- [ ] Citation allow-list validation test.
- [ ] Grounded answer + sources integration test.
- [ ] No evidence → no-answer integration test.
- [ ] Malformed model output test.
- [ ] Model timeout/provider failure test.
- [ ] Conversation ownership test.
- [ ] Prompt-injection regression fixture.
- [ ] All four scope rules end-to-end.

---

## [ ] task_11 — Chat UI and Citation Source Viewer

**Branch:** `task_11`  
**Commit message:** `Build chat interface with source citations`  
**Depends on:** `task_07`, `task_09`, `task_10`

### Implementation
- [ ] Build chat workspace, conversation history, message list, and composer using `shadcn/ui` components.
- [ ] Add scope selector: all docs/latest, one doc/latest, one doc/exact version.
- [ ] Prevent version selection without a document.
- [ ] Display active scope near composer so user knows what is searched.
- [ ] Render assistant Markdown safely; do not execute raw HTML.
- [ ] Render citation cards with document, version, page range, and excerpt.
- [ ] Make citations open source viewer at cited page/chunk.
- [ ] Use PDF viewer or extracted-text viewer; highlight excerpt if feasible.
- [ ] Distinguish no-answer from network/API failure.
- [ ] Add loading, empty conversation, no documents, and processing states.
- [ ] Restore conversation history on refresh.

### Acceptance criteria
- [ ] User can ask and view persisted responses.
- [ ] Scope changes affect subsequent requests.
- [ ] Citation navigation opens correct source location.
- [ ] Citation cannot expose another user's file.
- [ ] Insufficient evidence is clearly communicated.
- [ ] Model/PDF content cannot execute HTML/script in UI.

### Tests
- [ ] Scope selector component tests.
- [ ] Answer/no-answer/citation/error rendering tests.
- [ ] E2E all-documents chat.
- [ ] E2E document-specific chat.
- [ ] E2E historical-version chat.
- [ ] E2E citation opens correct page/source.
- [ ] Refresh restores conversation.
- [ ] Accessibility smoke tests.

---

## [ ] task_12 — Document Deletion and Cleanup

**Branch:** `task_12`  
**Commit message:** `Implement complete document deletion workflow`  
**Depends on:** `task_01`, `task_05`, `task_06`, `task_10`

### Implementation
- [ ] Decide/document policy for messages derived from deleted documents. Suggested MVP: remove citations to deleted chunks and redact/delete assistant messages whose evidence came exclusively from that document; preserve unrelated conversation content.
- [ ] Implement `DELETE /api/documents/:documentId`.
- [ ] Authenticate and verify ownership.
- [ ] Immediately exclude deletion-requested document from retrieval.
- [ ] Cancel/invalidate queued and running processing jobs safely.
- [ ] Use deletion state/outbox job for retryable DB + object-storage cleanup.
- [ ] Delete chunks/embeddings, versions, jobs, original objects, and affected citations/messages according to policy.
- [ ] Make deletion idempotent.
- [ ] Expose deletion status if asynchronous.
- [ ] Report complete only after object deletion is confirmed.
- [ ] Retry remaining work after partial failure.

### Acceptance criteria
- [ ] Deleted document disappears or is marked deleting immediately.
- [ ] Chunks are not retrievable after deletion request.
- [ ] Original files are removed after successful cleanup.
- [ ] Related records and citations follow documented policy.
- [ ] Partial storage failure is visible and retryable.
- [ ] User cannot delete another user's document.

### Tests
- [ ] Successful full deletion integration test.
- [ ] Verify object no longer exists in storage.
- [ ] Verify chunks are no longer retrievable.
- [ ] Verify versions/jobs cleanup.
- [ ] Verify message/citation deletion policy.
- [ ] Simulate storage failure then retry successfully.
- [ ] Repeated deletion request is safe.
- [ ] Cross-user deletion attempt test.

---

## [ ] task_13 — Security, Reliability, and E2E Validation

**Branch:** `task_13`  
**Commit message:** `Harden security and add end-to-end coverage`  
**Depends on:** `task_03`, `task_08`, `task_11`, `task_12`

### Implementation
- [ ] Audit every resource query for authenticated-user scoping.
- [ ] Add PostgreSQL RLS as defence in depth where feasible; document connection context/policies.
- [ ] Configure CORS allowlist, security headers, request size limits, and safe production errors.
- [ ] Rate-limit auth, upload, and chat endpoints.
- [ ] Validate uploads and prevent unsafe object key/path construction.
- [ ] Verify storage is private.
- [ ] Ensure logs omit secrets and full document text.
- [ ] Add structured operational logs for request/job IDs, durations, provider errors, and deletion failures.
- [ ] Add timeouts/bounded retries for AI and storage.
- [ ] Add worker graceful shutdown and stale-job recovery.
- [ ] Test malicious PDF instructions and unsafe HTML/script in extracted/model content.
- [ ] Create small evaluation fixtures with expected questions/source passages and unsupported questions.
- [ ] Tune topK/relevance threshold against fixtures rather than guessing.
- [ ] Run dependency/security audit and address relevant high-severity findings.

### Acceptance criteria
- [ ] User A cannot list/read/chat with/delete User B's resources.
- [ ] All retrieval scopes obey version rules.
- [ ] Unsupported questions do not produce fabricated facts.
- [ ] Citations map to actual chunks and page metadata.
- [ ] Prompt injection is treated as untrusted content.
- [ ] Deletion retry and status are truthful.
- [ ] No secrets or raw sensitive document text leak to logs/browser.

### Tests
- [ ] Two-user isolation E2E test.
- [ ] Upload → process → chat → citation → delete E2E.
- [ ] Successful newer version becomes default E2E.
- [ ] Failed newer version leaves old current E2E.
- [ ] Explicit historical version E2E.
- [ ] Prompt-injection regression test.
- [ ] Unsupported-question/no-answer regression.
- [ ] Partial deletion retry regression.
- [ ] Run full unit, integration, E2E, typecheck, lint, and build suite in CI.

---

## [ ] task_14 — Deployment, README, AI Setup, and Demo

**Branch:** `task_14`  
**Commit message:** `Prepare deployment documentation and demo`  
**Depends on:** `task_13`

### Implementation
- [ ] Provide one-command local startup (e.g. Docker Compose plus documented setup).
- [ ] Configure production deployment for web, API, worker, PostgreSQL, and private object storage.
- [ ] Deploy API and worker as separate processes/services.
- [ ] Configure production secrets through platform secret manager/environment.
- [ ] Add health/readiness checks and persistent volumes where required.
- [ ] Add CI for install, lint, typecheck, tests, and builds.
- [ ] Complete README: overview, architecture, stack, prerequisites, one-command startup, env vars, migrations, running services, RAG/version/citation flow, security/deletion, decisions/trade-offs, omitted features and reasons, biggest risks, test commands.
- [ ] Include `CLAUDE.md`, Cursor rules, or equivalent AI setup instructions.
- [ ] Document one AI-generated mistake and how it was caught/corrected.
- [ ] Record short demo: signup, upload, processing, chat, citations, version selection, deletion.
- [ ] State the architectural/product decision you would defend hardest.
- [ ] Verify deployed storage is private and no production secrets are committed.

### Acceptance criteria
- [ ] Evaluator can run app using README without undocumented steps.
- [ ] CI is green.
- [ ] Deployed URL works or local one-command startup is reliable.
- [ ] README covers every requested submission item.
- [ ] Demo demonstrates trust features, not just happy-path chat.

### Tests
- [ ] One-command startup from clean environment.
- [ ] Production builds for web/API/worker.
- [ ] Fresh production-like database migration.
- [ ] Deployed signup/login/upload/chat/citation/delete smoke test.
- [ ] Production secret/config validation.
- [ ] README and demo links work.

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
- [ ] Signup/login/logout.
- [ ] PDF upload and processing status.
- [ ] Document and version history.
- [ ] Chat across all latest successful versions.
- [ ] Chat with one document's latest version.
- [ ] Chat with an explicitly selected historical version.
- [ ] Clickable citations and source location.
- [ ] No-answer when evidence is insufficient.
- [ ] Delete document and clean stored/derived data.

### Trust
- [ ] Cross-user isolation tested.
- [ ] Failed upload never replaces current version.
- [ ] Old versions excluded from default retrieval.
- [ ] Citation IDs validated against retrieved chunks.
- [ ] Prompt injection treated as untrusted content.
- [ ] Storage private.
- [ ] Deletion retryable and completion truthful.
- [ ] No secrets or sensitive content in logs/repository.

### Submission
- [ ] Repository has meaningful task-sized commit history.
- [ ] README documents setup, architecture, decisions, trade-offs, omissions, and risks.
- [ ] AI setup instructions included.
- [ ] One AI mistake and detection/correction documented.
- [ ] Demo video available.
- [ ] Deployed URL or one-command startup available.

## Recommended execution order for the 48-hour build

1. `task_00` → `task_01` → `task_02`.
2. `task_03` and `task_05` can run in parallel.
3. `task_06` → `task_08` → `task_09` → `task_10` → `task_11`.
4. Build `task_04` and `task_07` with mocked API contracts in parallel where possible, then integrate.
5. `task_12` → `task_13` → `task_14`.

If time is tight, do not cut ownership checks, version isolation, citation validation, or honest no-answer behavior. Reduce visual polish and defer OCR, hybrid retrieval, reranking, streaming, and extra file formats.
