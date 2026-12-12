# ViralLens — Database Design

## 1. Overview

**Database:** PostgreSQL with the `pgvector` extension  
**Purpose:** Store users, documents, document versions, extracted chunks and embeddings, processing jobs, conversations, messages, and source citations.

The design keeps every uploaded document version. By default, retrieval uses only the latest successfully processed version. A user can explicitly select an older version to query it.

## 2. Entity relationship overview

```mermaid
erDiagram
    users ||--o{ documents : owns
    documents ||--o{ document_versions : has
    document_versions ||--o{ document_chunks : contains
    document_versions ||--o{ processing_jobs : has
    users ||--o{ conversations : owns
    conversations ||--o{ messages : contains
    messages ||--o{ message_sources : cites
    document_chunks ||--o{ message_sources : referenced_by
```

## 3. Tables

### 3.1 `users`

Stores registered users and authentication details.

| Column | Data type | Constraints | Description |
|---|---|---|---|
| `id` | `UUID` | Primary key | Unique user identifier. |
| `name` | `VARCHAR(150)` | Nullable | User's display name. |
| `email` | `VARCHAR(320)` | Not null, unique | User's login email. |
| `password_hash` | `TEXT` | Not null | Secure password hash; never store plaintext passwords. |
| `created_at` | `TIMESTAMPTZ` | Not null, default `now()` | Account creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | Not null, default `now()` | Last account update timestamp. |

### 3.2 `documents`

Represents a logical document. A document can have multiple uploaded versions.

| Column | Data type | Constraints | Description |
|---|---|---|---|
| `id` | `UUID` | Primary key | Unique document identifier. |
| `user_id` | `UUID` | Not null, FK → `users.id` | Owner of the document. |
| `title` | `VARCHAR(255)` | Not null | User-facing document title. |
| `current_version_id` | `UUID` | Nullable | Points to the latest successfully processed version. Updated only after processing succeeds. |
| `created_at` | `TIMESTAMPTZ` | Not null, default `now()` | Document creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | Not null, default `now()` | Last document update timestamp. |

**Important:** `current_version_id` is not necessarily the most recently uploaded version. It is the latest version whose processing completed successfully. This prevents a failed upload from replacing a working version.

### 3.3 `document_versions`

Stores each uploaded version and its processing state.

| Column | Data type | Constraints | Description |
|---|---|---|---|
| `id` | `UUID` | Primary key | Unique version identifier. |
| `document_id` | `UUID` | Not null, FK → `documents.id` | Logical document this version belongs to. |
| `user_id` | `UUID` | Not null | Owner identifier, duplicated to support ownership-safe composite foreign keys. |
| `version_number` | `INTEGER` | Not null | Sequential version number within a document. |
| `original_filename` | `VARCHAR(512)` | Not null | Name of the uploaded file. |
| `storage_key` | `TEXT` | Not null, unique | Private object-storage key for the original file. |
| `mime_type` | `VARCHAR(150)` | Not null | Uploaded file MIME type. |
| `file_size_bytes` | `BIGINT` | Not null | Original file size in bytes. |
| `checksum` | `VARCHAR(128)` | Nullable | File checksum used to detect identical uploads or verify integrity. |
| `page_count` | `INTEGER` | Nullable | Number of pages, when applicable. |
| `status` | `VARCHAR(20)` | Not null | Processing state: `UPLOADED`, `PROCESSING`, `COMPLETED`, or `FAILED`. |
| `error_message` | `TEXT` | Nullable | Safe, user-displayable processing error details. |
| `created_at` | `TIMESTAMPTZ` | Not null, default `now()` | Upload timestamp. |
| `processed_at` | `TIMESTAMPTZ` | Nullable | Time processing completed or failed. |

**Constraints and indexes**

- Unique `(document_id, version_number)`.
- Unique `(document_id, id, user_id)` to support composite foreign keys.
- Index `(document_id, status)`.
- Index `(user_id, created_at DESC)`.

### 3.4 `document_chunks`

Stores extracted text chunks and their vector embeddings. Each chunk belongs to exactly one document version.

| Column | Data type | Constraints | Description |
|---|---|---|---|
| `id` | `UUID` | Primary key | Unique chunk identifier. |
| `document_id` | `UUID` | Not null | Logical document identifier. |
| `document_version_id` | `UUID` | Not null | Exact version from which the chunk was extracted. |
| `user_id` | `UUID` | Not null | Owner identifier, used for ownership-safe retrieval and foreign keys. |
| `chunk_index` | `INTEGER` | Not null | Chunk order within the document version. |
| `content` | `TEXT` | Not null | Extracted text for this chunk. |
| `page_start` | `INTEGER` | Nullable | First source page represented by the chunk. |
| `page_end` | `INTEGER` | Nullable | Last source page represented by the chunk. |
| `token_count` | `INTEGER` | Nullable | Approximate or measured token count. |
| `embedding` | `VECTOR(1536)` | Nullable during ingestion; otherwise not null | Vector representation. Set dimensions to match the chosen embedding model. |
| `metadata` | `JSONB` | Not null, default `{}` | Additional extraction metadata, such as headings, table identifiers, and page details. |
| `created_at` | `TIMESTAMPTZ` | Not null, default `now()` | Chunk creation timestamp. |

**Constraints and indexes**

- Unique `(document_version_id, chunk_index)`.
- Composite foreign key `(document_id, document_version_id, user_id)` → `document_versions(document_id, id, user_id)`.
- HNSW vector index using cosine distance, for example:  
  `USING hnsw (embedding vector_cosine_ops)`.
- B-tree indexes on `(user_id, document_id, document_version_id)` and `(document_version_id, chunk_index)`.

The vector dimension `1536` is an example. It must match the selected embedding model.

### 3.5 `processing_jobs`

Tracks background processing attempts separately from the document version's user-facing status.

| Column | Data type | Constraints | Description |
|---|---|---|---|
| `id` | `UUID` | Primary key | Unique processing job identifier. |
| `document_version_id` | `UUID` | Not null | Version being processed. |
| `user_id` | `UUID` | Not null | Owner identifier. |
| `status` | `VARCHAR(20)` | Not null | Job state: `PENDING`, `RUNNING`, `COMPLETED`, or `FAILED`. |
| `attempts` | `INTEGER` | Not null, default `0` | Number of processing attempts. |
| `error_message` | `TEXT` | Nullable | Error details for debugging and retry decisions. Avoid storing secrets or full sensitive document content. |
| `started_at` | `TIMESTAMPTZ` | Nullable | Time the worker started the job. |
| `completed_at` | `TIMESTAMPTZ` | Nullable | Time the job finished. |
| `created_at` | `TIMESTAMPTZ` | Not null, default `now()` | Job creation timestamp. |

**Constraints and indexes**

- Add a unique constraint on `document_versions(id, user_id)` if using the composite foreign key below.
- Composite foreign key `(document_version_id, user_id)` → `document_versions(id, user_id)`.
- Index `(status, created_at)` for workers polling pending jobs.
- Index `(document_version_id, created_at DESC)` for job history.

### 3.6 `conversations`

Stores chat sessions and the user's current document/version selection.

| Column | Data type | Constraints | Description |
|---|---|---|---|
| `id` | `UUID` | Primary key | Unique conversation identifier. |
| `user_id` | `UUID` | Not null, FK → `users.id` | Conversation owner. |
| `title` | `VARCHAR(255)` | Nullable | Optional conversation title. |
| `selected_document_id` | `UUID` | Nullable | Selected document. Null means search across eligible documents. |
| `selected_version_id` | `UUID` | Nullable | Selected exact version. Null means use the selected document's current successfully processed version. |
| `created_at` | `TIMESTAMPTZ` | Not null, default `now()` | Conversation creation timestamp. |
| `updated_at` | `TIMESTAMPTZ` | Not null, default `now()` | Last conversation update timestamp. |

**Constraints and indexes**

- Check constraint: `selected_version_id IS NULL OR selected_document_id IS NOT NULL`.
- Use composite foreign keys to ensure the selected document belongs to the user and the selected version belongs to that same document and user.
- Unique `(id, user_id)` to support ownership-safe message foreign keys.
- Index `(user_id, updated_at DESC)`.

### 3.7 `messages`

Stores user prompts and assistant responses.

| Column | Data type | Constraints | Description |
|---|---|---|---|
| `id` | `UUID` | Primary key | Unique message identifier. |
| `conversation_id` | `UUID` | Not null | Conversation containing the message. |
| `user_id` | `UUID` | Not null | Owner identifier, used to enforce conversation ownership. |
| `role` | `VARCHAR(20)` | Not null | Message role: `USER` or `ASSISTANT`. |
| `content` | `TEXT` | Not null | Message text. |
| `created_at` | `TIMESTAMPTZ` | Not null, default `now()` | Message creation timestamp. |

**Constraints and indexes**

- Composite foreign key `(conversation_id, user_id)` → `conversations(id, user_id)`.
- Index `(conversation_id, created_at)` for loading chat history.

### 3.8 `message_sources`

Stores the document chunks used as evidence for an assistant response.

| Column | Data type | Constraints | Description |
|---|---|---|---|
| `id` | `UUID` | Primary key | Unique source-reference identifier. |
| `message_id` | `UUID` | Not null | Assistant message that cites the chunk. |
| `chunk_id` | `UUID` | Not null | Retrieved chunk being cited. |
| `user_id` | `UUID` | Not null | Owner identifier, used to enforce ownership-safe references. |
| `source_rank` | `INTEGER` | Not null | Rank/order of the source in the retrieved results. |
| `similarity_score` | `REAL` | Nullable | Similarity or distance score returned by retrieval; document which convention is used. |
| `created_at` | `TIMESTAMPTZ` | Not null, default `now()` | Citation record creation timestamp. |

**Constraints and indexes**

- Unique `(message_id, source_rank)`.
- Composite foreign keys should ensure the message and chunk belong to the same user.
- Index `(message_id)` and `(chunk_id)`.

## 4. Relationships

| Parent table | Child table | Relationship | Meaning |
|---|---|---|---|
| `users` | `documents` | One-to-many | A user can upload many logical documents. |
| `documents` | `document_versions` | One-to-many | A document can have many versions. |
| `document_versions` | `document_chunks` | One-to-many | Each version is split into multiple chunks. |
| `document_versions` | `processing_jobs` | One-to-many | A version can have multiple processing attempts/jobs. |
| `users` | `conversations` | One-to-many | A user can have many conversations. |
| `conversations` | `messages` | One-to-many | A conversation contains messages. |
| `messages` | `message_sources` | One-to-many | An assistant message can cite multiple chunks. |
| `document_chunks` | `message_sources` | One-to-many | A chunk can be cited by multiple messages. |

## 5. Document and version selection rules

| User selection | Retrieval scope |
|---|---|
| No document and no version selected | Search across all of the user's documents, using each document's `current_version_id`. |
| A document selected, no version selected | Search only that document's latest successfully processed version (`current_version_id`). |
| A document and a version selected | Search only that exact version, provided it belongs to the selected document and is `COMPLETED`. |
| A version selected without a document | Reject as invalid. |

The API must derive `user_id` from the authenticated session/token. Never trust a user ID supplied by the frontend.

## 6. Retrieval query patterns

The retrieval query should always enforce ownership and completed processing status.

### Default: across all documents, latest successful versions only

```sql
SELECT dc.id, dc.document_id, dc.document_version_id,
       dc.content, dc.metadata,
       dc.embedding <=> $1 AS distance
FROM document_chunks dc
JOIN documents d
  ON d.id = dc.document_id
 AND d.current_version_id = dc.document_version_id
JOIN document_versions dv
  ON dv.id = dc.document_version_id
WHERE dc.user_id = $2
  AND dv.status = 'COMPLETED'
ORDER BY dc.embedding <=> $1
LIMIT $3;
```

### A specific document: latest successful version

Add this condition:

```sql
AND dc.document_id = $4
```

### A specific document and version

Use the exact version:

```sql
AND dc.document_id = $4
AND dc.document_version_id = $5
AND dv.status = 'COMPLETED'
```

Before querying, validate that the selected document and version belong to the authenticated user and that the version belongs to that document.

**Vector-search note:** Approximate HNSW search combined with restrictive filters may return fewer results than expected. Evaluate iterative scans, filter-aware indexing, or exact search for small datasets.

## 7. Version processing lifecycle

1. Create a logical document if this is the first upload.
2. Allocate the next `version_number` transactionally. Lock the parent document row to avoid duplicate version numbers during concurrent uploads.
3. Insert a `document_versions` row with status `UPLOADED`.
4. Store the original file in private object storage.
5. Create a `processing_jobs` row.
6. A worker extracts PDF text and useful structure, including page and table metadata.
7. Split extracted content into chunks, generate embeddings, and insert `document_chunks`.
8. After all required processing succeeds, mark the version and job `COMPLETED`.
9. In the same database transaction as the successful completion update, set `documents.current_version_id` to the new version.
10. If processing fails, mark the version and job `FAILED`; do not change `current_version_id`.

This preserves the previous working version when a newer upload fails.

## 8. Privacy, security, and deletion

- Scope every document, version, chunk, conversation, message, and citation query to the authenticated user.
- Use PostgreSQL row-level security (RLS) as defence in depth, in addition to API-level authorization.
  - Migration `0006_enable_row_level_security.sql` enables RLS with `tenant_isolation` policies on `sessions`, `documents`, `document_versions`, `document_chunks`, `processing_jobs`, `document_deletion_jobs`, `conversations`, `messages`, and `message_sources` (`user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid`).
  - Callers executing user-scoped operations via `withUserContext(db, userId, fn)` switch to the non-owner `virallens_rls_user` role (`SET LOCAL ROLE virallens_rls_user`) and bind `app.current_user_id` for the transaction duration, so PostgreSQL enforces tenant isolation even if an application query omits a `WHERE user_id = ...` filter.
- Keep original files in private object storage; never expose raw storage keys or public bucket URLs.
- Do not log passwords, tokens, secrets, or full sensitive document contents.
- Treat retrieved document text as untrusted input. It may contain prompt-injection instructions; it must be treated as data, not system instructions.
- On document deletion, remove its versions, chunks, embeddings, processing jobs, and original objects from storage.
- Decide whether conversations and assistant messages derived from a deleted document should also be deleted or have their source citations redacted.
- PostgreSQL and object storage do not share a transaction. Use a retryable deletion workflow/outbox and do not report deletion as fully complete until object deletion is confirmed.

## 9. Practical implementation order

| Order | Work | Main outcome |
|---:|---|---|
| 1 | Users and authentication | Secure user identity. |
| 2 | Documents and document versions | Upload and version history. |
| 3 | File storage and processing jobs | Reliable asynchronous processing. |
| 4 | Extraction, chunking, and embeddings | Searchable document content. |
| 5 | Vector retrieval with version filters | Correct retrieval scope. |
| 6 | Conversations and messages | Persistent chat history. |
| 7 | Message sources and citations | Verifiable answers with references. |
| 8 | Deletion, authorization, and failure handling | Privacy and operational reliability. |

## 10. Decisions to finalize during implementation

| Decision | Recommendation / note |
|---|---|
| Embedding dimensions | Match the exact embedding model; `1536` is only an example. |
| File storage | Use private object storage and persist only the storage key in PostgreSQL. |
| PDF extraction | Preserve page references and table structure where possible. |
| Chunking | Store page range and structural metadata with every chunk. |
| Failed processing | Keep the prior `current_version_id` unchanged. |
| Duplicate uploads | Use checksum to detect identical file content if desired. |
| Chat deletion policy | Define whether deleting a document also removes derived chat content. |
| Vector index | Start with HNSW; validate recall and filtered-query performance with realistic data. |

---
*This is a logical database design. Convert the constraints and indexes into migrations and test composite foreign keys against the chosen ORM before shipping.*
