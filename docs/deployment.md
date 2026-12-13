# ViralLens — Production Deployment Guide

This guide describes how to deploy ViralLens with separate `web`, `api`, and `worker` processes backed by managed PostgreSQL (`pgvector`) and private S3-compatible object storage.

## 1. Service Topology

| Service | Process / Target | Port | Role |
|---|---|---|---|
| `web` | `Dockerfile` target `web` | `3000` | Next.js frontend UI |
| `api` | `Dockerfile` target `api` | `4000` | Express API, auth, upload coordination, chat orchestration |
| `worker` | `Dockerfile` target `worker` | none | Async extraction, chunking, embedding, and deletion retry |
| `migrate` | `Dockerfile` target `migrate` | none | One-shot SQL migration job (`npm run db:migrate`) |
| `postgres` | Managed PostgreSQL 16 + `pgvector` | `5432` | Relational data, RLS policies, and HNSW vector search |
| `s3` | Private AWS S3 / R2 / MinIO bucket | `443` | Private storage for original uploaded documents |

> **Important:** `api` and `worker` must run as separate processes. Document processing (PDF/DOC/DOCX/TXT extraction, chunking, embedding) happens asynchronously in `worker` so HTTP requests remain responsive.

## 2. Private Object Storage Requirements

1. Create a dedicated bucket (e.g. `virallens-prod`) with **Block All Public Access** enabled.
2. Enable server-side encryption (SSE-S3 or SSE-KMS).
3. Grant the `api` and `worker` IAM role/user least-privilege permissions scoped strictly to that bucket:
   - `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject`, `s3:HeadObject`, `s3:ListBucket`
4. Never expose `S3_ACCESS_KEY`, `S3_SECRET_KEY`, or raw storage keys to the browser. All downloads use server-verified ownership checks and short-lived pre-signed URLs or authenticated API streaming.

## 3. Secrets & Environment Configuration

Inject all secrets through your platform secret manager (AWS Secrets Manager, Render/Fly/Railway secrets, Vault, or Kubernetes Secrets). **Never commit `.env` or production secrets to git.**

Required production secrets and config:

- `NODE_ENV=production`
- `AUTH_SECRET` — at least 32 random bytes (`openssl rand -hex 32`)
- `DATABASE_URL` — TLS-enabled PostgreSQL connection string with `pgvector` extension available
- `ALLOWED_ORIGINS` — exact comma-separated frontend origin(s), e.g. `https://app.example.com`
- `NEXT_PUBLIC_API_URL` — public API origin baked into the `web` build, e.g. `https://api.example.com`
- `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` (plus `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE` if using non-AWS S3)
- `AI_API_KEY`, `AI_BASE_URL`, `CHAT_MODEL`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSIONS`

## 4. Health & Readiness Checks

- **API Liveness:** `GET /health` → `200 { "status": "ok", "service": "api", "timestamp": "..." }`
- **API Readiness:** `GET /ready` → verifies PostgreSQL (`SELECT 1`) and S3 bucket health (`200` when ready, `503` when degraded)
- **Web Liveness:** `GET /` → `200`
- **Worker:** emits structured JSON `worker_ready` log on startup and recovers stale running leases automatically on boot and polling intervals.

## 5. Deployment Steps

1. Run database migrations before starting new `api`/`worker` instances:
   ```bash
   npm run db:migrate
   ```
2. Build and start services using `docker-compose.prod.yml` (or deploy each `Dockerfile` target to your container platform):
   ```bash
   docker compose -f docker-compose.prod.yml up --build -d
   ```
3. Verify readiness and smoke-test the core user flow:
   - `GET https://<api-host>/ready` returns `200`
   - Sign up / sign in on `https://<web-host>`
   - Upload a document and confirm status transitions `UPLOADED` → `PROCESSING` → `COMPLETED`
   - Ask a grounded question and inspect citations
   - Upload a new version, verify default vs. historical version scoping
   - Delete a document and confirm both DB records and S3 object are removed
