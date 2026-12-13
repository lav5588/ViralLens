import { closeDbPool, getDb, loadLocalEnv } from '@virallens/db';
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
  loadLocalEnv();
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
export function startWorker(customDeps?: WorkerDependencies): () => Promise<void> {
  const readiness = getWorkerReadiness();
  const deps = customDeps ?? createRuntimeDependencies();
  console.info(
    JSON.stringify({
      timestamp: readiness.timestamp,
      event: 'worker_ready',
      workerId: deps.config.workerId,
      status: readiness.status,
    }),
  );

  let stopped = false;
  let activePollPromise: Promise<void> | null = null;
  let activeRecoveryPromise: Promise<void> | null = null;

  const poll = (): Promise<void> => {
    if (stopped || activePollPromise) {
      return activePollPromise ?? Promise.resolve();
    }
    activePollPromise = (async () => {
      try {
        while (!stopped) {
          const processed = await runWorkerIteration(deps);
          if (!processed) {
            break;
          }
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            event: 'worker_poll_error',
            workerId: deps.config.workerId,
            errorMessage: msg,
          }),
        );
      } finally {
        activePollPromise = null;
      }
    })();
    return activePollPromise;
  };

  const recoverStale = (): Promise<void> => {
    if (stopped || activeRecoveryPromise) {
      return activeRecoveryPromise ?? Promise.resolve();
    }
    activeRecoveryPromise = (async () => {
      try {
        const result = await recoverStaleRunningJobs(deps.db, {
          maxAttempts: deps.config.maxJobAttempts,
        });
        if (result.requeued > 0 || result.failed > 0) {
          console.info(
            JSON.stringify({
              timestamp: new Date().toISOString(),
              event: 'worker_stale_recovery',
              workerId: deps.config.workerId,
              requeued: result.requeued,
              failed: result.failed,
            }),
          );
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            event: 'worker_stale_recovery_error',
            workerId: deps.config.workerId,
            errorMessage: msg,
          }),
        );
      } finally {
        activeRecoveryPromise = null;
      }
    })();
    return activeRecoveryPromise;
  };

  void recoverStale().then(() => poll());

  const pollTimer = setInterval(() => {
    void poll();
  }, deps.config.pollIntervalMs);

  const staleTimer = setInterval(() => {
    void recoverStale();
  }, deps.config.staleCheckIntervalMs);

  const stop = async (shutdownTimeoutMs = 10_000): Promise<void> => {
    stopped = true;
    clearInterval(pollTimer);
    clearInterval(staleTimer);

    const inflight = Promise.allSettled([
      activePollPromise ?? Promise.resolve(),
      activeRecoveryPromise ?? Promise.resolve(),
    ]);

    await Promise.race([
      inflight,
      new Promise<void>((resolve) => setTimeout(resolve, shutdownTimeoutMs)),
    ]);

    console.info(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        event: 'worker_stopped',
        workerId: deps.config.workerId,
      }),
    );
  };

  return stop;
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

if (isEntrypoint) {
  const stop = startWorker();
  let shuttingDown = false;
  const handleSignal = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.info(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        event: 'worker_shutdown_signal',
        signal,
      }),
    );
    void stop()
      .then(() => closeDbPool())
      .finally(() => {
        process.exit(0);
      });
  };

  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));
}
