# ViralLens

Private, multi-user document-chat application using retrieval-augmented generation (RAG) with strict version isolation, source citations, and end-to-end deletion guarantees.

## Overview

ViralLens allows authenticated users to upload documents (`PDF`, `TXT`, `DOC`, `DOCX`), process them asynchronously into vector-indexed chunks, and chat with their documents with verifiable source citations. Every query is strictly scoped to the authenticated user and obeys deterministic document-version rules so failed or in-progress uploads never corrupt active answers.

## Architecture & Stack

- **Frontend (`apps/web`):** Next.js 16, React 19, TypeScript, Tailwind CSS, `shadcn/ui`
- **Backend API (`apps/api`):** Express 5, TypeScript (auth, document/version APIs, retrieval, chat orchestration, CSRF/origin/rate-limit middleware)
- **Background Worker (`apps/worker`):** TypeScript worker process (document text extraction, chunking, embedding generation, stale-lease recovery, and deletion outbox retries)
- **Shared Contracts (`packages/shared`):** Shared TypeScript types, error codes, and validation helpers
- **Database (`packages/db`):** PostgreSQL 16 + `pgvector` using `pg` (pooled connections), `drizzle-orm`, Row-Level Security (RLS), and versioned SQL migrations
- **Object Storage (`packages/storage`):** Private S3-compatible storage (SeaweedFS S3 locally via Docker Compose, AWS S3 or compatible private S3 in production)
- **CI/CD (`.github/workflows/ci.yml`):** Automated formatting, linting, typechecking, unit tests, PostgreSQL + S3 integration tests, and production builds

See [docs/architecture.md](./docs/architecture.md) and [docs/db_design.md](./docs/db_design.md) for detailed diagrams and schema design.

## Prerequisites

- **Node.js:** `>= 24.0.0`
- **npm:** `>= 10.0.0`
- **Docker & Docker Compose** (for one-command full-stack startup or local PostgreSQL + `pgvector` and SeaweedFS S3)

## One-Command Startup (Full Stack)

Only **Docker & Docker Compose** is required on the host (Node.js and `npm install` are not needed on the host—dependencies and builds run inside the containers).

Start PostgreSQL (`pgvector`), private S3 storage (SeaweedFS), run SQL migrations, and launch `api`, `worker`, and `web` as separate containers:

```bash
cp .env.example .env
```

Before running `docker compose up`, configure your AI provider settings in `.env`:

- `AI_API_KEY` — your OpenAI-compatible API key
- `AI_BASE_URL` — OpenAI-compatible API base URL (defaults to `https://api.openai.com/v1`)
- `CHAT_MODEL` — chat completion model (defaults to `gpt-4o-mini`)
- `EMBEDDING_MODEL` — embedding model (defaults to `text-embedding-3-small`; ensure `EMBEDDING_DIMENSIONS` matches)
- `AUTH_SECRET` — set a strong random secret for non-dev use

Then build and start the stack:

```bash
docker compose up --build -d
```

Once healthy:

- **Web UI:** `http://localhost:3000`
- **API Liveness:** `http://localhost:4000/health`
- **API Readiness (DB + S3):** `http://localhost:4000/ready`

To stop the stack (preserving volumes):

```bash
docker compose down
```

## Local Development Setup (Hot Reload)

1. Install dependencies from the repository root:

   ```bash
   npm install
   ```

2. Create your local environment file from the example:

   ```bash
   cp .env.example .env
   ```

3. Start only the infrastructure services (PostgreSQL + `pgvector` and SeaweedFS S3):

   ```bash
   docker compose up -d postgres s3
   ```

4. Run database migrations (and optionally seed demo data):

   ```bash
   npm run db:migrate
   npm run db:seed
   ```

5. Start the development servers (`web`, `api`, `worker`) as separate processes:

   ```bash
   npm run dev
   ```

   - Web: `http://localhost:3000`
   - API health check: `http://localhost:4000/health`
   - API readiness check: `http://localhost:4000/ready`

## Environment Variables

All local defaults are documented in [`.env.example`](./.env.example).

| Variable                   | Required     | Default / Example              | Secret  | Description                                        |
| -------------------------- | ------------ | ------------------------------ | ------- | -------------------------------------------------- |
| `NODE_ENV`                 | Yes          | `development`                  | No      | Runtime mode (`development`, `test`, `production`) |
| `API_PORT`                 | No           | `4000`                         | No      | Port for the Express API server                    |
| `WEB_PORT`                 | No           | `3000`                         | No      | Port for the Next.js web server                    |
| `NEXT_PUBLIC_API_URL`      | Yes          | `http://localhost:4000`        | No      | Public API base URL used by the browser            |
| `ALLOWED_ORIGINS`          | Yes          | `http://localhost:3000`        | No      | Comma-separated CORS/CSRF origin allowlist         |
| `AUTH_SECRET`              | Yes          | _(random 32+ bytes)_           | **Yes** | Session signing/hashing secret                     |
| `DATABASE_URL`             | Yes          | `postgresql://...`             | **Yes** | PostgreSQL connection string (`pgvector` enabled)  |
| `S3_ENDPOINT`              | Local/Custom | `http://localhost:8333`        | No      | S3-compatible endpoint URL (omit for AWS S3)       |
| `S3_REGION`                | Yes          | `us-east-1`                    | No      | S3 bucket region                                   |
| `S3_BUCKET`                | Yes          | `virallens-local`              | No      | Private S3 bucket name                             |
| `S3_ACCESS_KEY`            | Yes          | `virallens-local-access-key`   | **Yes** | S3 access key ID                                   |
| `S3_SECRET_KEY`            | Yes          | `virallens-local-secret-key`   | **Yes** | S3 secret access key                               |
| `S3_FORCE_PATH_STYLE`      | No           | `true` (local) / `false` (AWS) | No      | Use path-style S3 URLs                             |
| `AI_API_KEY`               | Yes          | —                              | **Yes** | OpenAI-compatible API key for chat & embeddings    |
| `AI_BASE_URL`              | No           | `https://api.openai.com/v1`    | No      | OpenAI-compatible API base URL                     |
| `CHAT_MODEL`               | No           | `gpt-4o-mini`                  | No      | Chat completion model                              |
| `EMBEDDING_MODEL`          | No           | `text-embedding-3-small`       | No      | Embedding model                                    |
| `EMBEDDING_DIMENSIONS`     | No           | `1536`                         | No      | Vector dimensions (must match `pgvector` schema)   |
| `CHAT_REQUEST_TIMEOUT_MS`  | No           | `30000`                        | No      | Timeout for upstream AI requests in ms             |
| `MAX_UPLOAD_SIZE_BYTES`    | No           | `20971520`                     | No      | Max upload size (20 MiB default)                   |
| `RETRIEVAL_TOP_K`          | No           | `8`                            | No      | Default number of chunks retrieved per query       |
| `RETRIEVAL_MAX_TOP_K`      | No           | `50`                           | No      | Upper bound for `topK`                             |
| `RETRIEVAL_MIN_SIMILARITY` | No           | `0.25`                         | No      | Minimum cosine similarity threshold                |
| `RETRIEVAL_SEARCH_MODE`    | No           | `hnsw`                         | No      | Vector search mode (`hnsw` or `exact`)             |

## Database Migrations & Running Services

- **Apply migrations:** `npm run db:migrate` (runs ordered SQL migrations in `packages/db/migrations/0001_*.sql` through `0007_*.sql`)
- **Seed local data:** `npm run db:seed`
- **Reset local database:** `npm run db:reset`
- **Run services individually (after `npm run build`):**
  - API: `npm run start -w apps/api`
  - Worker: `npm run start -w apps/worker`
  - Web: `npm run start -w apps/web`
- **Production deployment:** See [docs/deployment.md](./docs/deployment.md) and [`docker-compose.prod.yml`](./docker-compose.prod.yml) for running `web`, `api`, and `worker` as separate services with managed PostgreSQL, private S3, and platform secret management.

## RAG, Version Isolation, and Citation Flow

1. **Upload & Async Processing:** `POST /api/documents` (and version upload) validates MIME type/size, stores the original file in private S3 under a safe server-generated key, creates a `document_versions` row (`UPLOADED`) and a `processing_jobs` row (`PENDING`), and returns immediately.
2. **Worker Pipeline:** `apps/worker` claims jobs with a lease (`0004_processing_job_leases.sql`) and recovers stale leases on startup/polling. It downloads the file from private S3, extracts text (`pdfjs-dist`, `word-extractor`, or UTF-8 text), chunks with page metadata, generates embeddings, and persists `document_chunks`.
3. **Safe Current-Version Promotion:** `documents.current_version_id` is updated **only** after extraction, chunking, and embedding persistence all succeed. A failed or in-progress upload never replaces an existing working version.
4. **Deterministic Retrieval Scope:**
   - **No document, no version:** searches all of the user's documents, restricted strictly to each document's `current_version_id`.
   - **Document selected, no version:** searches only that document's `current_version_id`.
   - **Document and version selected:** searches only that exact `COMPLETED` version.
   - **Version without document:** rejected as invalid (`400`).
5. **Grounded Citations & No-Answer Policy:** If retrieved chunks are empty or below `RETRIEVAL_MIN_SIMILARITY`, the assistant returns a clear no-answer response instead of guessing. When answering, model-returned chunk IDs are validated against the exact allow-list of chunks retrieved for that request; unknown IDs are discarded, and valid citations retain document title, version number, page range, and excerpt.

## Security, Privacy, and Deletion

- **Tenant Isolation & RLS:** Every document, version, chunk, job, conversation, message, and citation query is scoped to the server-verified `userId`. PostgreSQL Row-Level Security (`0006_enable_row_level_security.sql`) provides defence in depth.
- **Transport & App Hardening:** Cookie-backed sessions with `HttpOnly`, `SameSite`, CSRF token + `Origin` checks, strict CORS allowlist, security headers, request body limits, and per-user/per-IP rate limiting on auth, upload, and chat endpoints.
- **Prompt Injection & XSS Defence:** Extracted document text and filenames are treated as untrusted data inside delimited context blocks, never system instructions. UI rendering sanitizes/escapes markdown and links.
- **Private Storage:** Original files live in a private S3 bucket; no bucket credentials or raw storage keys are exposed to the browser.
- **Idempotent Deletion (`0005_document_deletion_outbox.sql`):** Deletion-requested documents are excluded from retrieval immediately. PostgreSQL records and S3 objects are cleaned up via a retryable outbox so partial storage failures can be retried safely without leaving orphaned objects or broken states.

## Decisions & Trade-offs

- **PostgreSQL + `pgvector` over a separate vector DB:** Keeps relational ownership, version pointers, RLS policies, and vector search in one transactional database, avoiding cross-store sync bugs at the cost of scaling vector search within Postgres.
- **Database-backed job queue with leases over Redis/BullMQ:** Eliminates an extra broker service while supporting atomic job claiming, retries, and stale-lease recovery in `apps/worker`.
- **Separate `api` and `worker` processes:** Prevents heavy PDF/DOCX parsing and embedding batches from blocking API event loops and allows independent scaling.

## Omitted Features & Reasons

- **OCR for scanned image-only PDFs:** Excluded to keep the worker lightweight and deterministic within the build scope; text-based PDFs, TXT, DOC, and DOCX are supported.
- **Real-time streaming token SSE in chat:** Used request/response JSON with explicit citation allow-list validation so citations are verified before the response is persisted and rendered.
- **Multi-tenant organization/team sharing:** Intentionally omitted; ViralLens enforces strict single-user private ownership.

## Biggest Risks & Mitigations

- **Embedding model / dimension mismatch:** Changing `EMBEDDING_MODEL` without matching `EMBEDDING_DIMENSIONS` and schema vector dimensions will fail queries; mitigated by explicit config validation and migration alignment.
- **Prompt injection via malicious documents:** Embedded instructions in uploaded files could attempt to hijack answers; mitigated by untrusted-data framing, system-prompt isolation, and citation allow-list verification.
- **Partial deletion across DB and S3:** Network failures during S3 delete could leave orphaned files; mitigated by the durable deletion outbox and worker retry loop.

## Architectural Decision We Would Defend Hardest

**Separating `documents.current_version_id` from the latest uploaded `document_versions` row—and enforcing version isolation at the database query layer.**  
In document-chat systems, users frequently re-upload broken, scanned, or half-processed files. Updating the active pointer only after extraction, chunking, and embedding all succeed guarantees that a failed upload never breaks an already-working document, while preserving historical versions for explicit auditability without ever mixing old and new chunks in default retrieval.

## AI Setup & Documented AI Mistake

- **AI Setup:** See [CLAUDE.md](./CLAUDE.md), [`.cursor/rules/virallens.mdc`](./.cursor/rules/virallens.mdc), and [ai/instructions.md](./ai/instructions.md).
- **Example AI-Generated Mistake & Fix:** During multi-format document support and message-scoped document updates (commits `76bbad9` and `5d1c186`), new migration `0007_message_scoped_documents.sql` and `TXT`/`DOC`/`DOCX` validation were added, but the database integration test list and shared upload metadata unit tests still asserted the older migration list and PDF-only metadata. Running the full `npm run test` and `npm run test:integration` quality gates caught both mismatches immediately, and both test suites were updated to match the new contract.

## Demo

- **Demo Recording:** `[Add link to recorded demo video here]`
- **Demo Walkthrough Script:**
  1. Sign up / log in as User A.
  2. Upload a document (v1) and observe `UPLOADED` → `PROCESSING` → `COMPLETED`.
  3. Ask a grounded question and inspect the returned citations (document, version, page range, excerpt); ask an unsupported question and observe the grounded no-answer response.
  4. Upload v2 of the same document, verify default chat scopes to v2, then explicitly select v1 to query the historical version.
  5. Delete the document and verify it is immediately excluded from chat and removed from storage.

## Test & Quality Gate Commands

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run build
npm run test:integration   # requires PostgreSQL (pgvector) + S3 (SeaweedFS) running
```
