import { Router } from 'express';
import type pg from 'pg';
import { SearchQuerySchema, type SearchResponse } from '@taxi/shared';
import { searchRanks, searchRoutes } from '../geo/routes.ts';
import { parseInput } from '../http.ts';

/** GET /api/search: ranks by name and routes by end name or nickname (spec §8). Public. */
export function searchRouter(pool: pg.Pool): Router {
  const router = Router();

  router.get('/search', async (req, res) => {
    const { q } = parseInput(SearchQuerySchema, req.query);
    const [ranks, routes] = await Promise.all([searchRanks(pool, q), searchRoutes(pool, q)]);
    const body: SearchResponse = { ranks, routes };
    res.set('Cache-Control', 'no-store').json(body);
  });

  return router;
}
