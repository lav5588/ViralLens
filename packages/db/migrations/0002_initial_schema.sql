-- Initial ViralLens database schema matching docs/db_design.md.
-- {{EMBEDDING_DIMENSIONS}} is substituted by the migration runner from EMBEDDING_DIMENSIONS (default 1536).

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(150),
  email VARCHAR(320) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  current_version_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_documents_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_documents_user_updated_at
  ON documents (user_id, updated_at DESC);

CREATE TABLE document_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL,
  user_id UUID NOT NULL,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  original_filename VARCHAR(512) NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  mime_type VARCHAR(150) NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes >= 0),
  checksum VARCHAR(128),
  page_count INTEGER CHECK (page_count IS NULL OR page_count >= 0),
  status VARCHAR(20) NOT NULL CHECK (status IN ('UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  CONSTRAINT fk_document_versions_document_user
    FOREIGN KEY (document_id, user_id) REFERENCES documents(id, user_id) ON DELETE CASCADE,
  CONSTRAINT uq_document_versions_doc_version_num UNIQUE (document_id, version_number),
  CONSTRAINT uq_document_versions_doc_id_user UNIQUE (document_id, id, user_id),
  CONSTRAINT uq_document_versions_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_document_versions_document_status
  ON document_versions (document_id, status);

CREATE INDEX idx_document_versions_user_created_at
  ON document_versions (user_id, created_at DESC);

ALTER TABLE documents
  ADD CONSTRAINT fk_documents_current_version
  FOREIGN KEY (id, current_version_id, user_id)
  REFERENCES document_versions(document_id, id, user_id)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL,
  document_version_id UUID NOT NULL,
  user_id UUID NOT NULL,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  content TEXT NOT NULL,
  page_start INTEGER CHECK (page_start IS NULL OR page_start >= 1),
  page_end INTEGER CHECK (page_end IS NULL OR page_end >= 1),
  token_count INTEGER CHECK (token_count IS NULL OR token_count >= 0),
  embedding VECTOR({{EMBEDDING_DIMENSIONS}}),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_document_chunks_page_range
    CHECK (page_end IS NULL OR page_start IS NULL OR page_end >= page_start),
  CONSTRAINT uq_document_chunks_version_index UNIQUE (document_version_id, chunk_index),
  CONSTRAINT uq_document_chunks_id_user UNIQUE (id, user_id),
  CONSTRAINT fk_document_chunks_version_owner
    FOREIGN KEY (document_id, document_version_id, user_id)
    REFERENCES document_versions(document_id, id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX idx_document_chunks_embedding_hnsw
  ON document_chunks USING hnsw (embedding vector_cosine_ops);

CREATE INDEX idx_document_chunks_user_doc_version
  ON document_chunks (user_id, document_id, document_version_id);

CREATE INDEX idx_document_chunks_version_chunk_index
  ON document_chunks (document_version_id, chunk_index);

CREATE TABLE processing_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_version_id UUID NOT NULL,
  user_id UUID NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  error_message TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_processing_jobs_version_user
    FOREIGN KEY (document_version_id, user_id)
    REFERENCES document_versions(id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX idx_processing_jobs_status_created_at
  ON processing_jobs (status, created_at);

CREATE INDEX idx_processing_jobs_version_created_at
  ON processing_jobs (document_version_id, created_at DESC);

CREATE TABLE conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(255),
  selected_document_id UUID,
  selected_version_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_conversations_version_requires_document
    CHECK (selected_version_id IS NULL OR selected_document_id IS NOT NULL),
  CONSTRAINT fk_conversations_document_user
    FOREIGN KEY (selected_document_id, user_id)
    REFERENCES documents(id, user_id),
  CONSTRAINT fk_conversations_version_user
    FOREIGN KEY (selected_document_id, selected_version_id, user_id)
    REFERENCES document_versions(document_id, id, user_id),
  CONSTRAINT uq_conversations_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_conversations_user_updated_at
  ON conversations (user_id, updated_at DESC);

CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL,
  user_id UUID NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('USER', 'ASSISTANT')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_messages_conversation_user
    FOREIGN KEY (conversation_id, user_id)
    REFERENCES conversations(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT uq_messages_id_user UNIQUE (id, user_id)
);

CREATE INDEX idx_messages_conversation_created_at
  ON messages (conversation_id, created_at);

CREATE TABLE message_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL,
  chunk_id UUID NOT NULL,
  user_id UUID NOT NULL,
  source_rank INTEGER NOT NULL CHECK (source_rank >= 0),
  similarity_score REAL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_message_sources_message_rank UNIQUE (message_id, source_rank),
  CONSTRAINT fk_message_sources_message_user
    FOREIGN KEY (message_id, user_id)
    REFERENCES messages(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_message_sources_chunk_user
    FOREIGN KEY (chunk_id, user_id)
    REFERENCES document_chunks(id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX idx_message_sources_message_id
  ON message_sources (message_id);

CREATE INDEX idx_message_sources_chunk_id
  ON message_sources (chunk_id);
