# ViralLens

Private, multi-user document-chat application using retrieval-augmented generation (RAG) with version isolation and source citations.

## Architecture & Stack

- **Frontend (`apps/web`):** Next.js, React, TypeScript, Tailwind CSS, `shadcn/ui`
- **Backend API (`apps/api`):** Express, TypeScript
- **Background Worker (`apps/worker`):** TypeScript worker process
- **Shared Contracts (`packages/shared`):** Shared TypeScript types and validation helpers
- **Database (`packages/db`):** PostgreSQL + `pgvector` using `pg` (pooled connections) and `drizzle-orm` with versioned SQL migrations
- **Object Storage:** Private S3-compatible storage (MinIO locally, AWS S3 in production)

## Prerequisites

- **Node.js:** `>= 24.0.0`
- **npm:** `>= 10.0.0`
- **Docker & Docker Compose** (for local PostgreSQL + pgvector and MinIO S3-compatible storage)

## Local Setup

1. Install dependencies from the repository root:

   ```bash
   npm install
   ```

2. Create your local environment file from the example:

   ```bash
   cp .env.example .env
   ```

3. Start local infrastructure (PostgreSQL + pgvector and MinIO):

   ```bash
   docker compose up -d
   ```

4. Run database migrations (and optionally seed demo data):

   ```bash
   npm run db:migrate
   npm run db:seed
   ```

5. Start the development servers (`web`, `api`, `worker`):

   ```bash
   npm run dev
   ```

   - Web: `http://localhost:3000`
   - API health check: `http://localhost:4000/health`

## Quality & Verification Commands

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run build
```
