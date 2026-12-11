import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import type pg from 'pg';
import type { HealthResponse } from '@taxi/shared';
import { CLIENT_IP_HEADER, type Auth } from './auth.ts';
import { dbHealth } from './geo/index.ts';
import type { PrismaClient } from './generated/prisma/client.ts';
import { errorHandler, notFound, sameOrigin } from './http.ts';
import { legsRouter } from './routes/legs.ts';
import { meRouter } from './routes/me.ts';
import { ranksRouter } from './routes/ranks.ts';
import { routesRouter } from './routes/routes.ts';
import { searchRouter } from './routes/search.ts';
import { submissionsRouter } from './routes/submissions.ts';
import { viewportRouter } from './routes/viewport.ts';

export interface AppDeps {
  pool: pg.Pool;
  prisma: PrismaClient;
  auth: Auth;
}

export function createApp({ pool, prisma, auth }: AppDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');

  // Better Auth parses its own bodies, so it is mounted before express.json(). It reads
  // the client IP (for its rate limits) from a header only this server sets. `req.ip`
  // is the socket address; behind a hosting proxy, set Express's `trust proxy` then.
  app.all('/api/auth/{*splat}', (req, _res, next) => {
    req.headers[CLIENT_IP_HEADER] = req.ip ?? '';
    next();
  }, toNodeHandler(auth));

  // The api's own writes must come from the web app (CSRF); Better Auth checks its routes above.
  app.use('/api', sameOrigin(auth.options.baseURL));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res) => {
    const body: HealthResponse = { status: 'ok', db: await dbHealth(pool) };
    res.json(body);
  });
  app.use('/api', ranksRouter(pool, prisma, auth));
  app.use('/api', viewportRouter(pool));
  app.use('/api', legsRouter(pool, auth));
  app.use('/api', routesRouter(pool, prisma, auth));
  app.use('/api', submissionsRouter(pool, prisma, auth));
  app.use('/api', searchRouter(pool));
  app.use('/api', meRouter(auth));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
