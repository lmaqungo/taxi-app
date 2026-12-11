import { Router } from 'express';
import type pg from 'pg';
import {
  CreateRouteSchema,
  ENDPOINTS_MIN_APART_M,
  RouteParamsSchema,
  MAX_ROUTE_M,
  SUBMISSIONS_PER_DAY,
  isCovered,
  type CreatedRoute,
  type LngLat,
} from '@taxi/shared';
import type { Auth } from '../auth.ts';
import { dayAgo } from '../daily.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { Aborted, routeThrough, withRouting } from '../geo/legs.ts';
import { rankLocations } from '../geo/ranks.ts';
import { routeById } from '../geo/routes.ts';
import { insertRoute } from '../geo/submissions.ts';
import { HttpError, clientGone, parseInput } from '../http.ts';
import { requireUser, sessionUser } from '../session.ts';
import { NOT_COVERED, setServerTiming } from './legs.ts';

/** Database CHECKs that a valid-looking request can still hit, and what to tell the user. */
const CONSTRAINT_MESSAGES: Record<string, string> = {
  submission_endpoints_apart: `The start and the end must be at least ${ENDPOINTS_MIN_APART_M} m apart.`,
  submission_ranks_differ: "A route can't start and end at the same rank.",
};

function constraintOf(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'constraint' in err && typeof err.constraint === 'string'
    ? err.constraint
    : undefined;
}

/** POST /api/routes: save a new route (spec §7.1.9, rules 1 and 9–14). GET /api/routes/:routeId: the drawer (§6). */
export function routesRouter(pool: pg.Pool, prisma: PrismaClient, auth: Auth): Router {
  const router = Router();

  // The detail drawer (§6): public. A route whose current submission is deleted is gone (rule 17).
  router.get('/routes/:routeId', async (req, res) => {
    const { routeId } = parseInput(RouteParamsSchema, req.params);
    const route = await routeById(pool, routeId);
    if (!route) throw new HttpError(404, 'route not found');
    res.set('Cache-Control', 'no-store').json(route);
  });

  router.post('/routes', requireUser(auth), async (req, res) => {
    const user = sessionUser(res);
    const body = parseInput(CreateRouteSchema, req.body);

    // §9: new routes and route updates per user per rolling 24 hours. Soft-deleted
    // submissions count, so deleting and re-submitting can't get around the limit.
    const recent = await prisma.submission.count({ where: { authorId: user.id, createdAt: { gt: dayAgo() } } });
    if (recent >= SUBMISSIONS_PER_DAY) {
      throw new HttpError(429, `You can add up to ${SUBMISSIONS_PER_DAY} routes a day. Try again tomorrow.`);
    }

    // A dot placed on a rank sits at the rank itself, wherever the client says it is.
    const rankIds = [...new Set(body.points.flatMap((p) => (p.rankId ? [p.rankId] : [])))];
    const ranks = await rankLocations(pool, rankIds);
    if (ranks.size < rankIds.length) throw new HttpError(422, 'A rank on this route is no longer on the map.');
    const points: LngLat[] = body.points.map((p) => (p.rankId ? ranks.get(p.rankId)! : p.at));
    if (!points.every(isCovered)) throw new HttpError(422, NOT_COVERED);

    // Rule 10: the server computes the path from the points, never trusting the client's.
    let routed;
    try {
      const { result, timing } = await withRouting(pool, clientGone(res), (db) => routeThrough(db, points));
      setServerTiming(res, timing);
      routed = result;
    } catch (err) {
      if (err instanceof Aborted) return;
      throw err;
    }
    if (routed.status === 'no_path') {
      throw new HttpError(422, 'There is no legal way between some of the dots. Move a dot or add one.', { legs: routed.legs });
    }
    if (routed.status === 'too_long') throw new HttpError(422, `A route can be at most ${MAX_ROUTE_M / 1000} km long.`);
    if (routed.status === 'empty') throw new HttpError(422, CONSTRAINT_MESSAGES['submission_endpoints_apart']!);

    const first = body.points[0]!;
    const last = body.points.at(-1)!;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created: CreatedRoute = await insertRoute(client, {
        authorId: user.id,
        geometry: routed.geometry,
        dots: points.slice(1, -1),
        originRankId: first.rankId ?? null,
        destinationRankId: last.rankId ?? null,
        originLabel: body.originLabel ?? null,
        destinationLabel: body.destinationLabel ?? null,
        // §4: a roadside end keeps the nearest named street, for its default label and search.
        originStreet: first.rankId ? null : (routed.legs[0]?.fromStreet ?? null),
        destinationStreet: last.rankId ? null : (routed.legs.at(-1)?.toStreet ?? null),
        nickname: body.nickname ?? null,
        operatingStart: body.operatingStart ?? null,
        operatingEnd: body.operatingEnd ?? null,
        operatingNote: body.operatingNote ?? null,
        fareCents: body.fareCents ?? null,
      });
      await client.query('COMMIT');
      res.status(201).set('Cache-Control', 'no-store').json(created);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      const message = CONSTRAINT_MESSAGES[constraintOf(err) ?? ''];
      if (message) throw new HttpError(422, message);
      throw err;
    } finally {
      client.release();
    }
  });

  return router;
}
