import { Router } from 'express';
import type pg from 'pg';
import { SubmissionParamsSchema, VOTES_PER_DAY, VoteBodySchema, type VoteValue } from '@taxi/shared';
import type { Auth } from '../auth.ts';
import { dayAgo } from '../daily.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import { submissionById } from '../geo/routes.ts';
import { setVote } from '../geo/votes.ts';
import { HttpError, parseInput } from '../http.ts';
import { requireUser, sessionUser } from '../session.ts';

/**
 * PUT and DELETE /api/submissions/:submissionId/vote: cast, change or withdraw a vote
 * (rules 15–17). GET /api/submissions/:submissionId: one version, to preview from the
 * version history (§6).
 */
export function submissionsRouter(pool: pg.Pool, prisma: PrismaClient, auth: Auth): Router {
  const router = Router();

  router.get('/submissions/:submissionId', async (req, res) => {
    const { submissionId } = parseInput(SubmissionParamsSchema, req.params);
    const submission = await submissionById(pool, submissionId);
    if (!submission) throw new HttpError(404, 'This version is no longer available.');
    res.set('Cache-Control', 'no-store').json(submission);
  });

  async function vote(userId: string, submissionId: string, value: VoteValue | null) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const outcome = await setVote(client, { userId, submissionId, value, now: new Date() });
      await client.query('COMMIT');
      if (outcome.kind === 'not_found') throw new HttpError(404, 'This version is no longer on the map.');
      if (outcome.kind === 'history') throw new HttpError(409, "Former versions can't be voted on.");
      if (outcome.kind === 'own') throw new HttpError(403, "You can't vote on your own route.");
      return outcome.result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  router.put('/submissions/:submissionId/vote', requireUser(auth), async (req, res) => {
    const user = sessionUser(res);
    const { submissionId } = parseInput(SubmissionParamsSchema, req.params);
    const { value } = parseInput(VoteBodySchema, req.body);
    // §9: votes cast or changed per user per rolling 24 hours.
    const recent = await prisma.vote.count({ where: { userId: user.id, updatedAt: { gt: dayAgo() } } });
    if (recent >= VOTES_PER_DAY) throw new HttpError(429, `You can vote up to ${VOTES_PER_DAY} times a day. Try again tomorrow.`);
    res.set('Cache-Control', 'no-store').json(await vote(user.id, submissionId, value));
  });

  router.delete('/submissions/:submissionId/vote', requireUser(auth), async (req, res) => {
    const user = sessionUser(res);
    const { submissionId } = parseInput(SubmissionParamsSchema, req.params);
    res.set('Cache-Control', 'no-store').json(await vote(user.id, submissionId, null));
  });

  return router;
}
