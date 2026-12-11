// Votes, route status and review rounds (spec §5 rules 7 and 15–17, Status). The rules
// are pure functions here, so the api and the web app share one definition and the
// thresholds are unit-tested.
import { z } from 'zod';
import { CONFIRMED_MIN_NET, CONTESTED_MAX_GAP, CONTESTED_MIN_ROUND_SCORE } from './limits.ts';

/** An upvote or a downvote (rule 15). */
export const VoteValueSchema = z.union([z.literal(1), z.literal(-1)]);
export type VoteValue = z.infer<typeof VoteValueSchema>;

/** Body of PUT /api/submissions/:submissionId/vote. */
export const VoteBodySchema = z.object({ value: VoteValueSchema });
export type VoteBody = z.infer<typeof VoteBodySchema>;

/** Path parameter of /api/submissions/:submissionId. */
export const SubmissionParamsSchema = z.object({ submissionId: z.uuid() });

/** The scores of a submission after a vote changed. `roundScore` is null with no round open. */
export const VoteResultSchema = z.object({
  net: z.number().int(),
  roundScore: z.number().int().nullable(),
  myVote: VoteValueSchema.nullable(),
});
export type VoteResult = z.infer<typeof VoteResultSchema>;

export const ROUTE_STATUSES = ['confirmed', 'contested', 'new'] as const;
export const RouteStatusSchema = z.enum(ROUTE_STATUSES);
export type RouteStatus = z.infer<typeof RouteStatusSchema>;

/** The two highest values, highest first (missing ones are undefined). */
function topTwo(scores: number[]): [number | undefined, number | undefined] {
  const sorted = [...scores].sort((a, b) => b - a);
  return [sorted[0], sorted[1]];
}

/**
 * A route's status (§5 [S]). `net` is the current submission's net score over all its votes;
 * `roundScores` are the round scores of the current submission and its pending updates while
 * a review round is open, else null.
 * - Contested: a round is open and the top two round scores are both ≥ 3 and within 2 of
 *   each other. Takes precedence over the two below.
 * - Confirmed: net ≥ 3. New: otherwise.
 */
export function routeStatus({ net, roundScores }: { net: number; roundScores: number[] | null }): RouteStatus {
  if (roundScores) {
    const [first, second] = topTwo(roundScores);
    if (
      first !== undefined &&
      second !== undefined &&
      second >= CONTESTED_MIN_ROUND_SCORE &&
      first - second <= CONTESTED_MAX_GAP
    ) {
      return 'contested';
    }
  }
  return net >= CONFIRMED_MIN_NET ? 'confirmed' : 'new';
}

/**
 * The submission that becomes current when a review round closes (rule 7): the one with the
 * highest round score among the current submission and the pending updates. A tie for the
 * top, between any of them and including a round nobody voted in, keeps the current one [S].
 */
export function roundWinner(currentId: string, scores: { submissionId: string; roundScore: number }[]): string {
  const [first, second] = topTwo(scores.map((s) => s.roundScore));
  if (first === undefined || first === second) return currentId;
  return scores.find((s) => s.roundScore === first)!.submissionId;
}
