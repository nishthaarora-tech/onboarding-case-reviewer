import type { HealthResponse } from '@onboarding/shared';
import express, { type Express } from 'express';
import type { AppConfig } from './config.ts';

export function createApp(config: AppConfig): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    const body: HealthResponse = { status: 'ok', aiProvider: config.ai.provider };
    res.json(body);
  });

  return app;
}
