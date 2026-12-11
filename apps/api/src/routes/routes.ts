import { Router, type Response } from 'express';
import type pg from 'pg';
import {
  CreateRouteSchema,
  ENDPOINTS_MIN_APART_M,
  REVIEW_ROUND_DAYS,
  RouteParamsSchema,
  MAX_ROUTE_M,
  SUBMISSIONS_PER_DAY,
  isCovered,
  type CreatedRoute,
  type CreatedUpdate,
  type LngLat,
} from '@taxi/shared';
import type { z } from 'zod';
import type { Auth } from '../auth.ts';
import { dayAgo } from '../daily.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { Aborted, routeThrough, withRouting } from '../geo/legs.ts';
import { rankLocations } from '../geo/ranks.ts';
import { closeDueRounds } from '../geo/rounds.ts';
import { routeById } from '../geo/routes.ts';
import { insertRoute, insertUpdate, type NewSubmission } from '../geo/submissions.ts';
import { HttpError, clientGone, parseInput } from '../http.ts';
import { maybeUser, optionalUser, requireUser, sessionUser } from '../session.ts';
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

/**
 * Checks the daily limit and computes a submission from the request body (§7.1.9, §7.4.4):
 * the server routes the points itself (rule 10) and refuses no-path legs, over-long routes
 * and uncovered points. Null when the client went away while routing.
 */
async function prepareSubmission(
  pool: pg.Pool,
  prisma: PrismaClient,
  res: Response,
  authorId: string,
  body: z.output<typeof CreateRouteSchema>,
): Promise<NewSubmission | null> {
  // §9: new routes and route updates per user per rolling 24 hours. Soft-deleted
  // submissions count, so deleting and re-submitting can't get around the limit.
  const recent = await prisma.submission.count({ where: { authorId, createdAt: { gt: dayAgo() } } });
  if (recent >= SUBMISSIONS_PER_DAY) {
    throw new HttpError(429, `You can add up to ${SUBMISSIONS_PER_DAY} routes and route updates a day. Try again tomorrow.`);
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
    if (err instanceof Aborted) return null;
    throw err;
  }
  if (routed.status === 'no_path') {
    throw new HttpError(422, 'There is no legal way between some of the dots. Move a dot or add one.', { legs: routed.legs });
  }
  if (routed.status === 'too_long') throw new HttpError(422, `A route can be at most ${MAX_ROUTE_M / 1000} km long.`);
  if (routed.status === 'empty') throw new HttpError(422, CONSTRAINT_MESSAGES['submission_endpoints_apart']!);

  const first = body.points[0]!;
  const last = body.points.at(-1)!;
  return {
    authorId,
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
  };
}

/** Runs `write` in a transaction, turning the database CHECKs a valid request can hit into 422s. */
async function inTransaction<T>(pool: pg.Pool, write: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await write(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    const message = CONSTRAINT_MESSAGES[constraintOf(err) ?? ''];
    if (message) throw new HttpError(422, message);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * POST /api/routes: save a new route (spec §7.1.9, rules 1 and 9–14).
 * POST /api/routes/:routeId/updates: suggest a route update (§7.4, rules 6–7).
 * GET /api/routes/:routeId: the drawer (§6), with the caller's votes when signed in.
 */
export function routesRouter(pool: pg.Pool, prisma: PrismaClient, auth: Auth): Router {
  const router = Router();

  // The detail drawer (§6): public. A route whose current submission is deleted is gone
  // (rule 17). A due review round is closed first, so the drawer never shows a stale result.
  router.get('/routes/:routeId', optionalUser(auth), async (req, res) => {
    const { routeId } = parseInput(RouteParamsSchema, req.params);
    await closeDueRounds(pool, new Date(), routeId);
    const route = await routeById(pool, routeId, maybeUser(res)?.id ?? null);
    if (!route) throw new HttpError(404, 'route not found');
    res.set('Cache-Control', 'no-store').json(route);
  });

  router.post('/routes', requireUser(auth), async (req, res) => {
    const user = sessionUser(res);
    const body = parseInput(CreateRouteSchema, req.body);
    const submission = await prepareSubmission(pool, prisma, res, user.id, body);
    if (!submission) return;
    const created: CreatedRoute = await inTransaction(pool, (client) => insertRoute(client, submission, new Date()));
    res.status(201).set('Cache-Control', 'no-store').json(created);
  });

  router.post('/routes/:routeId/updates', requireUser(auth), async (req, res) => {
    const user = sessionUser(res);
    const { routeId } = parseInput(RouteParamsSchema, req.params);
    const body = parseInput(CreateRouteSchema, req.body);
    const gone = 'This route is no longer on the map.';
    const exists = await prisma.route.count({ where: { id: routeId, currentSubmission: { is: { deletedAt: null } } } });
    if (!exists) throw new HttpError(404, gone);
    // A round that is due closes before the update arrives: the update opens a new round
    // instead of joining one that is over.
    await closeDueRounds(pool, new Date(), routeId);
    const submission = await prepareSubmission(pool, prisma, res, user.id, body);
    if (!submission) return;
    const update = await inTransaction(pool, (client) =>
      insertUpdate(client, routeId, submission, { now: new Date(), roundDays: REVIEW_ROUND_DAYS }),
    );
    if (!update) throw new HttpError(404, gone);
    const created: CreatedUpdate = { routeId, submissionId: update.submissionId, roundEndsAt: update.roundEndsAt.toISOString() };
    res.status(201).set('Cache-Control', 'no-store').json(created);
  });

  return router;
}
