import { Router, type Response } from 'express';
import type pg from 'pg';
import { LegsRequestSchema, isCovered, type LegsResponse } from '@taxi/shared';
import type { Auth } from '../auth.ts';
import { Aborted, routeLegs, withRouting, type Timing } from '../geo/legs.ts';
import { HttpError, clientGone, parseInput } from '../http.ts';
import { requireUser } from '../session.ts';

export const NOT_COVERED = "This area isn't covered yet.";

/** Reports queue and compute time apart (FINDINGS: the spike's single timing mixed them). */
export function setServerTiming(res: Response, t: Timing): void {
  res.set('Server-Timing', `queue;dur=${t.queueMs.toFixed(1)}, compute;dur=${t.computeMs.toFixed(1)}`);
}

/**
 * POST /api/legs: live legs while drawing (spec §7.1.6, §7.3.7). The client sends only the
 * legs it doesn't have yet, so each dot change costs about the same however long the
 * route is. Signed-in users only: routing is the api's most expensive work.
 */
export function legsRouter(pool: pg.Pool, auth: Auth): Router {
  const router = Router();

  router.post('/legs', requireUser(auth), async (req, res) => {
    const { runs } = parseInput(LegsRequestSchema, req.body);
    if (!runs.flat().every(isCovered)) throw new HttpError(422, NOT_COVERED);
    try {
      const { result, timing } = await withRouting(pool, clientGone(res), async (db) => {
        const out: LegsResponse['runs'] = [];
        for (const run of runs) out.push(await routeLegs(db, run));
        return out;
      });
      setServerTiming(res, timing);
      const body: LegsResponse = { runs: result };
      res.set('Cache-Control', 'no-store').json(body);
    } catch (err) {
      if (err instanceof Aborted) return; // the client has gone: nobody to answer
      throw err;
    }
  });

  return router;
}
