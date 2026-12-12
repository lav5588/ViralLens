ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_documents_user_active
  ON documents (user_id, updated_at DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE processing_jobs
  DROP CONSTRAINT IF EXISTS processing_jobs_status_check,
  DROP CONSTRAINT IF EXISTS chk_processing_jobs_status;

ALTER TABLE processing_jobs
  ADD CONSTRAINT chk_processing_jobs_status
  CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'));

CREATE TABLE IF NOT EXISTS document_deletion_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL,
  user_id UUID NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED')),
  storage_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  db_cleaned_at TIMESTAMPTZ,
  storage_cleaned_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_document_deletion_jobs_doc_user UNIQUE (document_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_document_deletion_jobs_status_retry
  ON document_deletion_jobs (status, next_retry_at)
  WHERE status IN ('PENDING', 'FAILED');
