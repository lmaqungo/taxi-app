import express from 'express';
import type pg from 'pg';
import type { HealthResponse } from '@taxi/shared';
import { dbHealth } from './geo/index.ts';
import { errorHandler, notFound } from './http.ts';
import { viewportRouter } from './routes/viewport.ts';

export interface AppDeps {
  pool: pg.Pool;
}

export function createApp({ pool }: AppDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res) => {
    const body: HealthResponse = { status: 'ok', db: await dbHealth(pool) };
    res.json(body);
  });
  app.use('/api', viewportRouter(pool));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
