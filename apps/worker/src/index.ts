import { closeDbPool, getDb } from '@virallens/db';
import { createHealthStatus, type HealthStatus } from '@virallens/shared';
import { createStorageService } from '@virallens/storage';
import { parseWorkerConfig } from './config.js';
import { OpenAIEmbeddingProvider } from './embeddings.js';
import { recoverStaleRunningJobs } from './job-repository.js';
import { runWorkerIteration, type WorkerDependencies } from './processor.js';

/**
 * Returns the current worker readiness payload.
 */
export function getWorkerReadiness(): HealthStatus {
  return createHealthStatus('worker');
}

function createRuntimeDependencies(): WorkerDependencies {
  const config = parseWorkerConfig();
  if (!config.aiApiKey) {
    throw new Error('AI_API_KEY environment variable is required to start the worker');
  }

  return {
    db: getDb(),
    storage: createStorageService(),
    embeddingProvider: new OpenAIEmbeddingProvider({
      apiKey: config.aiApiKey,
      baseUrl: config.aiBaseUrl,
      model: config.embeddingModel,
      dimensions: config.embeddingDimensions,
      maxBatchSize: config.embeddingBatchSize,
    }),
    config,
  };
}

/**
 * Starts the background worker process with job polling, stale-lease recovery, and shutdown handlers.
 */
export function startWorker(customDeps?: WorkerDependencies): () => void {
  const readiness = getWorkerReadiness();
  const deps = customDeps ?? createRuntimeDependencies();
  console.info(
    `[worker] ready (${readiness.status}) id=${deps.config.workerId} at ${readiness.timestamp}`,
  );

  let stopped = false;
  let processing = false;
  let recovering = false;

  const poll = async (): Promise<void> => {
    if (stopped || processing) {
      return;
    }
    processing = true;
    try {
      while (!stopped) {
        const processed = await runWorkerIteration(deps);
        if (!processed) {
          break;
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`[worker] poll iteration error: ${msg}`);
    } finally {
      processing = false;
    }
  };

  const recoverStale = async (): Promise<void> => {
    if (stopped || recovering) {
      return;
    }
    recovering = true;
    try {
      const result = await recoverStaleRunningJobs(deps.db, {
        maxAttempts: deps.config.maxJobAttempts,
      });
      if (result.requeued > 0 || result.failed > 0) {
        console.info(
          `[worker] stale lease recovery: requeued=${String(result.requeued)} failed=${String(result.failed)}`,
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`[worker] stale recovery error: ${msg}`);
    } finally {
      recovering = false;
    }
  };

  void recoverStale().then(() => poll());

  const pollTimer = setInterval(() => {
    void poll();
  }, deps.config.pollIntervalMs);

  const staleTimer = setInterval(() => {
    void recoverStale();
  }, deps.config.staleCheckIntervalMs);

  const stop = (): void => {
    stopped = true;
    clearInterval(pollTimer);
    clearInterval(staleTimer);
    console.info('[worker] stopped');
  };

  return stop;
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

if (isEntrypoint) {
  const stop = startWorker();
  const handleSignal = (signal: string): void => {
    console.info(`[worker] received ${signal}, shutting down`);
    stop();
    void closeDbPool().finally(() => {
      process.exit(0);
    });
  };

  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));
}
