import { closeDbPool, loadLocalEnv } from '@virallens/db';
import { createApp } from './app.js';

loadLocalEnv();

const port = Number(process.env.API_PORT ?? 4000);
const app = createApp();

const server = app.listen(port, () => {
  console.info(`[api] listening on http://localhost:${String(port)}`);
});

function shutdown(signal: string): void {
  console.info(`[api] received ${signal}, shutting down`);
  server.close(() => {
    void closeDbPool().finally(() => {
      process.exit(0);
    });
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
