import { useId, useState } from 'react';
import type { NearbyRank } from '@taxi/shared';
import { PRIMARY, SECONDARY } from '../ui/classes.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { formatDistance } from './format.ts';

interface Props {
  ranks: NearbyRank[];
  /** The rank the user meant is already on the map: nothing is created. */
  onChoose: (rank: NearbyRank) => void;
  onCreateAnyway: () => void;
  onClose: () => void;
}

/**
 * Rule 4: before a new rank is created near existing ones, offer those first. A
 * duplicate needs an explicit confirmation (the checkbox).
 */
export function NearbyRankDialog({ ranks, onChoose, onCreateAnyway, onClose }: Props) {
  const id = useId();
  const [confirmed, setConfirmed] = useState(false);
  const title = ranks.length === 1 ? 'There is a rank nearby' : 'There are ranks nearby';

  return (
    <Dialog title={title} onClose={onClose}>
      <p>If it&apos;s one of these, it&apos;s already on the map and there&apos;s nothing to add.</p>
      <ul className="flex flex-col gap-2">
        {ranks.map((rank) => (
          <li key={rank.rankId}>
            <button type="button" onClick={() => onChoose(rank)} className={SECONDARY}>
              That&apos;s the one: {rank.name}{' '}
              <span className="font-normal">({formatDistance(rank.distanceM)} away)</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-3 border-t-2 border-flag-black pt-4">
        <label htmlFor={`${id}-confirm`} className="flex items-start gap-3">
          <input
            id={`${id}-confirm`}
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="mt-1 size-5 shrink-0 accent-flag-green focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green"
          />
          <span>None of these is the rank I mean. It&apos;s a different rank.</span>
        </label>
        <button type="button" onClick={onCreateAnyway} disabled={!confirmed} className={PRIMARY}>
          Create a new rank anyway
        </button>
      </div>
    </Dialog>
  );
}
