import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { LngLat, NearbyRank, Rank } from '@taxi/shared';
import { fetchNearbyRanks } from '../api.ts';
import { NearbyRankDialog } from './NearbyRankDialog.tsx';
import { RankNameDialog } from './RankNameDialog.tsx';

/** null: the default step, decided by the nearby check. */
type Step = { kind: 'nearby'; ranks: NearbyRank[] } | { kind: 'name'; confirmDuplicate: boolean } | null;

interface Props {
  at: LngLat;
  onCreated: (rank: Rank) => void;
  /** The user picked an existing rank instead (rule 4). */
  onChoseExisting: (rank: NearbyRank) => void;
  /** Dismissed, or the nearby check failed. */
  onDone: (message?: string) => void;
}

/**
 * Creating a rank at a tapped spot (spec §7.5). Ranks within RANK_DUPLICATE_RADIUS_M are
 * offered first (rule 4); otherwise it goes straight to naming. Key it by the spot.
 */
export function CreateRankFlow({ at, onCreated, onChoseExisting, onDone }: Props) {
  const [step, setStep] = useState<Step>(null);
  // Under 'ranks' so creating a rank refreshes it (RankNameDialog).
  const nearby = useQuery({
    queryKey: ['ranks', 'nearby', at],
    queryFn: ({ signal }) => fetchNearbyRanks(at, fetch, signal),
    staleTime: 0,
  });

  // Without the rule 4 check, nothing is created.
  const failed = nearby.isError;
  useEffect(() => {
    if (failed) onDone("Couldn't check for ranks nearby. Try again.");
  }, [failed, onDone]);

  if (nearby.isPending || nearby.isError) {
    return (
      <p role="status" className="border-2 border-flag-black bg-flag-white px-3 py-1 text-sm font-bold text-flag-black">
        Checking for ranks nearby…
      </p>
    );
  }

  const current: Step = step ?? (nearby.data.length > 0 ? { kind: 'nearby', ranks: nearby.data } : { kind: 'name', confirmDuplicate: false });

  if (current.kind === 'nearby') {
    return (
      <NearbyRankDialog
        ranks={current.ranks}
        onChoose={onChoseExisting}
        onCreateAnyway={() => setStep({ kind: 'name', confirmDuplicate: true })}
        onClose={() => onDone()}
      />
    );
  }
  return (
    <RankNameDialog
      at={at}
      confirmDuplicate={current.confirmDuplicate}
      onCreated={onCreated}
      onNearby={(ranks) => setStep({ kind: 'nearby', ranks })}
      onClose={() => onDone()}
    />
  );
}
