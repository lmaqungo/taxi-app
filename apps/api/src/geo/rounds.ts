// Closing review rounds (spec §5 rule 7, §7.4.6–7). Part of the `geo` module, next to the
// score SQL. The winner rule itself is `roundWinner` in @taxi/shared.
import type pg from 'pg';
import { roundWinner } from '@taxi/shared';
import { ROUND_SCORE_OF } from './votes.ts';

/**
 * Closes every review round due at `now` (`round_ends_at <= now`), or only route `routeId`'s.
 * Called by the periodic job and before a route is read, so a late job never shows a stale
 * result (§7.4.7). Each route closes in its own transaction. Returns how many closed.
 */
export async function closeDueRounds(pool: pg.Pool, now: Date, routeId?: string): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT r.id FROM route r WHERE r.round_ends_at <= $1 AND ($2::uuid IS NULL OR r.id = $2::uuid) ORDER BY r.round_ends_at`,
    [now, routeId ?? null],
  );
  let closed = 0;
  for (const { id } of rows) {
    if (await closeRound(pool, id, now)) closed++;
  }
  return closed;
}

/**
 * Closes route `routeId`'s round if it is still due (rule 7): the submission with the highest
 * round score, among the current one and the pending updates, becomes current; a tie keeps
 * the current one. A replaced current submission moves to the version history, and the
 * losing updates are soft-deleted. The route row is locked, so two closers can't both close
 * it: the second finds the round already closed and does nothing.
 */
async function closeRound(pool: pg.Pool, routeId: string, now: Date): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const route = await client.query<{ current_submission_id: string }>(
      `SELECT r.current_submission_id FROM route r WHERE r.id = $1 AND r.round_ends_at <= $2 FOR UPDATE`,
      [routeId, now],
    );
    const currentId = route.rows[0]?.current_submission_id;
    if (!currentId) {
      await client.query('COMMIT');
      return false;
    }

    const scores = await client.query<{ submission_id: string; round_score: number }>(
      `SELECT s.id AS submission_id, ${ROUND_SCORE_OF('s', 'r')} AS round_score
       FROM submission s JOIN route r ON r.id = s.route_id
       WHERE s.route_id = $1 AND s.state IN ('current', 'pending') AND s.deleted_at IS NULL`,
      [routeId],
    );
    const winnerId = roundWinner(
      currentId,
      scores.rows.map((s) => ({ submissionId: s.submission_id, roundScore: s.round_score })),
    );

    if (winnerId !== currentId) {
      // In this order: at most one current submission per route at any time (rule 5).
      await client.query(`UPDATE submission SET state = 'history', replaced_at = $2 WHERE id = $1`, [currentId, now]);
      await client.query(`UPDATE submission SET state = 'current' WHERE id = $1`, [winnerId]);
    }
    await client.query(
      `UPDATE submission SET deleted_at = $2 WHERE route_id = $1 AND state = 'pending' AND deleted_at IS NULL`,
      [routeId, now],
    );
    await client.query(
      `UPDATE route SET current_submission_id = $2, round_started_at = NULL, round_ends_at = NULL WHERE id = $1`,
      [routeId, winnerId],
    );
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
