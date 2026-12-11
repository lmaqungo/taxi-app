import { Router } from 'express';
import type pg from 'pg';
import {
  CreateRankSchema,
  NearbyRanksQuerySchema,
  RANK_CHANGES_PER_DAY,
  RANK_DUPLICATE_RADIUS_M,
  RANKS_PER_DAY,
  RankParamsSchema,
  UpdateRankSchema,
  isCovered,
  type NearbyRanksResponse,
} from '@taxi/shared';
import type { Auth } from '../auth.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { insertRank, rankById, ranksNear } from '../geo/ranks.ts';
import { HttpError, parseInput } from '../http.ts';
import { requireUser, sessionUser } from '../session.ts';

/** Most ranks GET /api/ranks/nearby and the rule 4 conflict list. */
const NEARBY_LIMIT = 5;

const DAY_MS = 24 * 60 * 60 * 1000;
const dayAgo = () => new Date(Date.now() - DAY_MS);

type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

/**
 * The checks shared by rename and delete (§7.6): the rank exists and isn't deleted, and
 * the user is under the daily limit of rank changes (§9). Returns the current name.
 */
async function startChange(tx: Tx, rankId: string, userId: string): Promise<string> {
  const rank = await tx.rank.findFirst({ where: { id: rankId, deletedAt: null }, select: { name: true } });
  if (!rank) throw new HttpError(404, 'rank not found');
  const recent = await tx.rankChange.count({ where: { userId, createdAt: { gt: dayAgo() } } });
  if (recent >= RANK_CHANGES_PER_DAY) {
    throw new HttpError(429, `You can rename or delete up to ${RANK_CHANGES_PER_DAY} ranks a day. Try again tomorrow.`);
  }
  return rank.name;
}

/** The rank endpoints (spec §4, §7.5, §7.6, rule 4). */
export function ranksRouter(pool: pg.Pool, prisma: PrismaClient, auth: Auth): Router {
  const router = Router();

  // Ranks within the rule 4 radius of a point, for the prompt before a rank is created.
  // Registered before /ranks/:rankId so "nearby" isn't taken for an id.
  router.get('/ranks/nearby', async (req, res) => {
    const { at } = parseInput(NearbyRanksQuerySchema, req.query);
    const body: NearbyRanksResponse = { ranks: await ranksNear(pool, at, RANK_DUPLICATE_RADIUS_M, NEARBY_LIMIT) };
    res.set('Cache-Control', 'no-store').json(body);
  });

  router.post('/ranks', requireUser(auth), async (req, res) => {
    const user = sessionUser(res);
    const { name, location, confirmDuplicate } = parseInput(CreateRankSchema, req.body);
    if (!isCovered(location)) throw new HttpError(422, "This area isn't covered yet.");

    // §9: ranks per user per rolling 24 hours. Soft-deleted ranks count, so deleting
    // and re-creating can't get around the limit.
    const recent = await prisma.rank.count({ where: { createdById: user.id, createdAt: { gt: dayAgo() } } });
    if (recent >= RANKS_PER_DAY) {
      throw new HttpError(429, `You can add up to ${RANKS_PER_DAY} ranks a day. Try again tomorrow.`);
    }

    // Rule 4: a rank near an existing one needs the user's explicit confirmation.
    if (!confirmDuplicate) {
      const nearby = await ranksNear(pool, location, RANK_DUPLICATE_RADIUS_M, NEARBY_LIMIT);
      if (nearby.length > 0) throw new HttpError(409, 'rank nearby', { ranks: nearby });
    }

    const rank = await insertRank(pool, { name, location, createdById: user.id });
    res.status(201).set('Cache-Control', 'no-store').json(rank);
  });

  // The rank dialog (§6, §7.6): public.
  router.get('/ranks/:rankId', async (req, res) => {
    const { rankId } = parseInput(RankParamsSchema, req.params);
    const rank = await rankById(pool, rankId);
    if (!rank) throw new HttpError(404, 'rank not found');
    res.set('Cache-Control', 'no-store').json(rank);
  });

  // Rename (§7.6). Any registered user; logged as a RankChange. The same name is a no-op.
  router.patch('/ranks/:rankId', requireUser(auth), async (req, res) => {
    const user = sessionUser(res);
    const { rankId } = parseInput(RankParamsSchema, req.params);
    const { name } = parseInput(UpdateRankSchema, req.body);

    await prisma.$transaction(async (tx) => {
      const current = await tx.rank.findFirst({ where: { id: rankId, deletedAt: null }, select: { name: true } });
      if (current?.name === name) return;
      const oldName = await startChange(tx, rankId, user.id);
      await tx.rank.update({ where: { id: rankId }, data: { name } });
      await tx.rankChange.create({ data: { rankId, userId: user.id, kind: 'rename', oldName, newName: name } });
    });

    const rank = await rankById(pool, rankId);
    if (!rank) throw new HttpError(404, 'rank not found');
    res.set('Cache-Control', 'no-store').json(rank);
  });

  // Soft delete (§7.6, rule 4). Any registered user; refused while a route uses the rank.
  router.delete('/ranks/:rankId', requireUser(auth), async (req, res) => {
    const user = sessionUser(res);
    const { rankId } = parseInput(RankParamsSchema, req.params);

    await prisma.$transaction(async (tx) => {
      const used = await tx.submission.findMany({
        where: { deletedAt: null, OR: [{ originRankId: rankId }, { destinationRankId: rankId }] },
        distinct: ['routeId'],
        select: { routeId: true },
      });
      if (used.length > 0) {
        const routes = used.length === 1 ? '1 route' : `${used.length} routes`;
        throw new HttpError(409, `Used by ${routes}, so it can't be deleted.`, { routeCount: used.length });
      }
      const oldName = await startChange(tx, rankId, user.id);
      await tx.rank.update({ where: { id: rankId }, data: { deletedAt: new Date() } });
      await tx.rankChange.create({ data: { rankId, userId: user.id, kind: 'delete', oldName } });
    });

    res.status(204).end();
  });

  return router;
}
