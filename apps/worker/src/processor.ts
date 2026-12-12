import type { Readable } from 'node:stream';
import { sanitizeDbError, type Database } from '@virallens/db';
import {
  sanitizeStorageError,
  StorageObjectNotFoundError,
  type StorageService,
} from '@virallens/storage';
import { chunkDocument } from './chunker.js';
import type { WorkerConfig } from './config.js';
import { embedTextsWithRetry, type EmbeddingProvider } from './embeddings.js';
import { StorageDownloadError, WorkerProcessingError } from './errors.js';
import {
  claimNextPendingJob,
  completeJobSuccess,
  failJob,
  processNextDeletionJob,
  renewJobLease,
  type ClaimedJob,
} from './job-repository.js';
import { extractPdfDocument } from './pdf-extractor.js';

export interface WorkerDependencies {
  db: Database;
  storage: StorageService;
  embeddingProvider: EmbeddingProvider;
  config: WorkerConfig;
  extractPdf?: typeof extractPdfDocument;
  sleep?: (ms: number) => Promise<void>;
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

function sanitizeErrorForStorage(error: unknown): { message: string; retryable: boolean } {
  if (error instanceof WorkerProcessingError) {
    return {
      message: error.message.slice(0, 1000),
      retryable: error.retryable,
    };
  }
  if (error instanceof Error) {
    if (error.message.includes('Failed query:')) {
      const causeMsg =
        error.cause instanceof Error ? sanitizeDbError(error.cause) : 'Database query failed';
      return {
        message: `Database persistence failed: ${causeMsg}`.slice(0, 1000),
        retryable: false,
      };
    }
    return {
      message: sanitizeStorageError(sanitizeDbError(error)).slice(0, 1000),
      retryable: false,
    };
  }
  return {
    message: 'Unexpected PDF processing error',
    retryable: false,
  };
}

/**
 * Executes the full PDF ingestion pipeline for a claimed job:
 * download -> extract -> chunk -> embed -> idempotent transactional persist + promote.
 * Never logs extracted document text.
 */
export async function processClaimedJob(
  job: ClaimedJob,
  deps: WorkerDependencies,
): Promise<'completed' | 'requeued' | 'failed' | 'cancelled'> {
  const leaseIntervalMs = Math.max(1000, Math.floor(deps.config.leaseDurationMs / 3));
  const leaseTimer = setInterval(() => {
    void renewJobLease(deps.db, {
      jobId: job.jobId,
      workerId: deps.config.workerId,
      leaseDurationMs: deps.config.leaseDurationMs,
    }).catch((err: unknown) => {
      console.warn(
        `[worker] lease renewal failed for job=${job.jobId}: ${sanitizeErrorForStorage(err).message}`,
      );
    });
  }, leaseIntervalMs);
  leaseTimer.unref();

  try {
    let pdfBuffer: Buffer;
    try {
      const download = await deps.storage.download(job.storageKey);
      pdfBuffer = await streamToBuffer(download.body);
    } catch (error) {
      const retryable = !(error instanceof StorageObjectNotFoundError);
      throw new StorageDownloadError(
        `Failed to download PDF from storage: ${sanitizeStorageError(error)}`,
        { retryable, cause: error },
      );
    }

    const extract = deps.extractPdf ?? extractPdfDocument;
    const extracted = await extract(pdfBuffer);

    const chunks = chunkDocument(extracted, {
      maxTokens: deps.config.chunkMaxTokens,
      overlapTokens: deps.config.chunkOverlapTokens,
    });

    if (chunks.length === 0) {
      throw new WorkerProcessingError('Document produced zero chunks after extraction', {
        code: 'EMPTY_CHUNKS',
        retryable: false,
      });
    }

    const embeddings = await embedTextsWithRetry(
      chunks.map((chunk) => chunk.content),
      deps.embeddingProvider,
      {
        batchSize: deps.config.embeddingBatchSize,
        maxRetries: deps.config.embeddingMaxRetries,
        baseDelayMs: deps.config.embeddingRetryBaseMs,
        sleep: deps.sleep,
      },
    );

    const embeddedChunks = chunks.map((chunk, index) => ({
      ...chunk,
      embedding: embeddings[index]!,
    }));

    const completionStatus = await completeJobSuccess(deps.db, {
      jobId: job.jobId,
      documentVersionId: job.documentVersionId,
      documentId: job.documentId,
      userId: job.userId,
      pageCount: extracted.pageCount,
      chunks: embeddedChunks,
    });

    if (completionStatus === 'cancelled') {
      console.info(
        `[worker] skipped promotion for cancelled/deleted job=${job.jobId} document=${job.documentId} version=${job.documentVersionId}`,
      );
      return 'cancelled';
    }

    console.info(
      `[worker] completed job=${job.jobId} document=${job.documentId} version=${job.documentVersionId} pages=${String(extracted.pageCount)} chunks=${String(chunks.length)}`,
    );

    return 'completed';
  } catch (error) {
    const { message, retryable } = sanitizeErrorForStorage(error);
    const outcome = await failJob(deps.db, {
      jobId: job.jobId,
      documentVersionId: job.documentVersionId,
      errorMessage: message,
      retryable,
      attempts: job.attempts,
      maxAttempts: deps.config.maxJobAttempts,
    });

    console.warn(
      `[worker] ${outcome} job=${job.jobId} document=${job.documentId} version=${job.documentVersionId} attempt=${String(job.attempts)}/${String(deps.config.maxJobAttempts)} reason="${message}"`,
    );

    return outcome;
  } finally {
    clearInterval(leaseTimer);
  }
}

/**
 * Claims and processes at most one pending job. Returns true if a job was processed.
 */
export async function runWorkerIteration(deps: WorkerDependencies): Promise<boolean> {
  const processedDeletion = await processNextDeletionJob(deps.db, deps.storage);
  if (processedDeletion) {
    return true;
  }

  const job = await claimNextPendingJob(deps.db, {
    workerId: deps.config.workerId,
    leaseDurationMs: deps.config.leaseDurationMs,
  });

  if (!job) {
    return false;
  }

  await processClaimedJob(job, deps);
  return true;
}
