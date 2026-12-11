// Votes and scores (spec §5 rules 7 and 15–17). Part of the `geo` module, next to the route
// reads that select the scores. The status and winner rules themselves are pure functions in
// @taxi/shared (`routeStatus`, `roundWinner`); this file only counts votes.
import type { VoteResult, VoteValue } from '@taxi/shared';
import type { Queryable } from './index.ts';

/** Net score of submission `s` (alias): upvotes − downvotes over all its votes. */
export const NET_OF = (s: string) => `(SELECT coalesce(sum(v.value), 0)::int FROM vote v WHERE v.submission_id = ${s}.id)`;

/**
 * Round score of submission `s` on route `r` (aliases): the votes cast or changed since the
 * open round started (rule 7), or null with no round open.
 */
export const ROUND_SCORE_OF = (s: string, r: string) => `(CASE WHEN ${r}.round_started_at IS NULL THEN NULL ELSE (
  SELECT coalesce(sum(v.value), 0)::int FROM vote v
  WHERE v.submission_id = ${s}.id AND v.updated_at >= ${r}.round_started_at) END)`;

/**
 * The round scores of every submission in the open round of route `r` (alias): the current
 * submission and the pending updates, without soft-deleted ones (rule 17). Null with no round.
 */
export const ROUND_SCORES_OF = (r: string) => `(CASE WHEN ${r}.round_started_at IS NULL THEN NULL ELSE (
  SELECT coalesce(array_agg(${ROUND_SCORE_OF('p', r)}), '{}')
  FROM submission p
  WHERE p.route_id = ${r}.id AND p.state IN ('current', 'pending') AND p.deleted_at IS NULL) END)`;

export type VoteOutcome =
  | { kind: 'done'; result: VoteResult }
  | { kind: 'not_found' }
  /** A version-history submission: read-only (rule 8). */
  | { kind: 'history' }
  /** The voter wrote it (rule 16). */
  | { kind: 'own' };

/**
 * Casts, changes (`value`) or withdraws (null) `userId`'s vote on a submission (rule 15).
 * Every cast sets `updated_at`, so voting again in a review round makes the vote count in it
 * (rule 7). Run it in a transaction: the submission row is locked (FOR SHARE) so a round
 * can't close under the vote. Soft-deleted submissions count as not found (rule 17).
 */
export async function setVote(
  db: Queryable,
  { userId, submissionId, value, now }: { userId: string; submissionId: string; value: VoteValue | null; now: Date },
): Promise<VoteOutcome> {
  const { rows } = await db.query<{ state: string; author_id: string }>(
    `SELECT s.state, s.author_id FROM submission s WHERE s.id = $1 AND s.deleted_at IS NULL FOR SHARE`,
    [submissionId],
  );
  const submission = rows[0];
  if (!submission) return { kind: 'not_found' };
  if (submission.state === 'history') return { kind: 'history' };
  if (submission.author_id === userId) return { kind: 'own' };

  if (value === null) {
    await db.query('DELETE FROM vote WHERE user_id = $1 AND submission_id = $2', [userId, submissionId]);
  } else {
    await db.query(
      `INSERT INTO vote (user_id, submission_id, value, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)
       ON CONFLICT (user_id, submission_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [userId, submissionId, value, now],
    );
  }
  const scores = await db.query<{ net: number; round_score: number | null }>(
    `SELECT ${NET_OF('s')} AS net, ${ROUND_SCORE_OF('s', 'r')} AS round_score
     FROM submission s JOIN route r ON r.id = s.route_id WHERE s.id = $1`,
    [submissionId],
  );
  const { net, round_score } = scores.rows[0]!;
  return { kind: 'done', result: { net, roundScore: round_score, myVote: value } };
}
