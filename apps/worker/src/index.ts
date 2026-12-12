import { closeDbPool } from '@virallens/db';
import { createHealthStatus, type HealthStatus } from '@virallens/shared';

/**
 * Returns the current worker readiness payload.
 */
export function getWorkerReadiness(): HealthStatus {
  return createHealthStatus('worker');
}

/**
 * Starts the background worker process and registers shutdown handlers.
 */
export function startWorker(): () => void {
  const readiness = getWorkerReadiness();
  console.info(`[worker] ready (${readiness.status}) at ${readiness.timestamp}`);

  const keepAlive = setInterval(() => {
    // Heartbeat timer keeps the worker alive until job polling is added in task_08.
  }, 60_000);

  const stop = (): void => {
    clearInterval(keepAlive);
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
