ALTER TABLE processing_jobs
  ADD COLUMN lease_expires_at TIMESTAMPTZ,
  ADD COLUMN worker_id VARCHAR(128);

CREATE INDEX idx_processing_jobs_running_lease
  ON processing_jobs (status, lease_expires_at)
  WHERE status = 'RUNNING';
