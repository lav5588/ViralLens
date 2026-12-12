import express, { type Express } from 'express';
import { createHealthStatus } from '@virallens/shared';

/**
 * Creates the Express application with base health routes.
 */
export function createApp(): Express {
  const app = express();

  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.status(200).json(createHealthStatus('api'));
  });

  return app;
}
