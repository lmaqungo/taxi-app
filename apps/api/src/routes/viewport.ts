import { Router } from 'express';
import type pg from 'pg';
import { ViewportQuerySchema } from '@taxi/shared';
import { ranksInBbox, routesInBbox } from '../geo/viewport.ts';
import { parseInput } from '../http.ts';

/** GET /api/routes and GET /api/ranks for the map viewport (spec §6). */
export function viewportRouter(pool: pg.Pool): Router {
  const router = Router();

  router.get('/routes', async (req, res) => {
    const { bbox } = parseInput(ViewportQuerySchema, req.query);
    res.set('Cache-Control', 'no-store').json(await routesInBbox(pool, bbox));
  });

  router.get('/ranks', async (req, res) => {
    const { bbox } = parseInput(ViewportQuerySchema, req.query);
    res.set('Cache-Control', 'no-store').json(await ranksInBbox(pool, bbox));
  });

  return router;
}
