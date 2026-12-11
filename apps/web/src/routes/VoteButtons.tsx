import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { SubmissionDetail, VoteValue } from '@taxi/shared';
import { authClient } from '../account/authClient.ts';
import { vote } from '../api.ts';
import { ALERT } from '../ui/classes.ts';
import { formatScore } from './format.ts';

const VOTE =
  'grid size-11 place-items-center border-2 border-flag-black bg-flag-white text-xl font-black text-flag-black shadow-[3px_3px_0_0_var(--color-flag-black)] aria-pressed:bg-flag-gold active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-50 disabled:shadow-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green';

interface Props {
  submission: SubmissionDetail;
  /** Whether a review round is open: then the round score is shown too (rule 7). */
  inRound: boolean;
  /** Signed out: voting needs an account (§2). */
  onNeedAccount: () => void;
}

/**
 * Up and down votes on one version (rules 15–16). Pressing your vote again withdraws it.
 * Your own version can't be voted on. A vote refreshes the drawer and the map's status.
 */
export function VoteButtons({ submission, inRound, onNeedAccount }: Props) {
  const { data: session } = authClient.useSession();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: (value: VoteValue | null) => vote(submission.submissionId, value),
    onSuccess: async (outcome) => {
      if (outcome.kind === 'refused') setError(outcome.message);
      // The drawer's detail and the map's routes (status) are both under 'routes'.
      await queryClient.invalidateQueries({ queryKey: ['routes'] });
    },
    onError: () => setError("Couldn't reach the server. Try again."),
  });

  function press(value: VoteValue) {
    setError(null);
    if (!session) return onNeedAccount();
    mutation.mutate(submission.myVote === value ? null : value);
  }

  const disabled = submission.mine || mutation.isPending;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Vote up: this is accurate"
          aria-pressed={submission.myVote === 1}
          disabled={disabled}
          onClick={() => press(1)}
          className={VOTE}
        >
          ▲
        </button>
        <p className="min-w-16 text-center font-black" aria-live="polite">
          <span className="block text-xl">{formatScore(submission.net)}</span>
          <span className="block text-xs font-bold">net votes</span>
        </p>
        <button
          type="button"
          aria-label="Vote down: this is wrong"
          aria-pressed={submission.myVote === -1}
          disabled={disabled}
          onClick={() => press(-1)}
          className={VOTE}
        >
          ▼
        </button>
        {inRound && submission.roundScore !== null && (
          <p className="text-sm font-bold">{formatScore(submission.roundScore)} in this review</p>
        )}
      </div>
      {submission.mine && <p className="text-sm">You added this version, so you can&apos;t vote on it.</p>}
      {error && (
        <p role="alert" className={ALERT}>
          {error}
        </p>
      )}
    </div>
  );
}
