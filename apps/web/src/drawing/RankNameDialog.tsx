import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { RANK_NAME_MAX, RankNameSchema, type LngLat, type NearbyRank, type Rank } from '@taxi/shared';
import { createRank } from '../api.ts';
import { ALERT, FIELD, PRIMARY } from '../ui/classes.ts';
import { Dialog } from '../ui/Dialog.tsx';

interface Props {
  at: LngLat;
  /** The user explicitly confirmed a new rank near existing ones (rule 4). */
  confirmDuplicate: boolean;
  onCreated: (rank: Rank) => void;
  /** Ranks appeared nearby since the check (rule 4): ask again. */
  onNearby: (ranks: NearbyRank[]) => void;
  onClose: () => void;
}

/** Names and creates a rank at the tapped spot (§7.5). The new rank shows on the map at once. */
export function RankNameDialog({ at, confirmDuplicate, onCreated, onNearby, onClose }: Props) {
  const ids = useId();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = RankNameSchema.safeParse(new FormData(event.currentTarget).get('name') ?? '');
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the name');

    setBusy(true);
    try {
      const result = await createRank({ name: parsed.data, location: at, confirmDuplicate });
      if (result.kind === 'refused') return setError(result.message);
      // The map's rank layer and every nearby list are under the 'ranks' key.
      await queryClient.invalidateQueries({ queryKey: ['ranks'] });
      if (result.kind === 'nearby') return onNearby(result.ranks);
      onCreated(result.rank);
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Name the rank" onClose={onClose}>
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-name`} className="font-bold">
            Rank name
          </label>
          <input
            id={`${ids}-name`}
            name="name"
            maxLength={RANK_NAME_MAX}
            required
            autoComplete="off"
            aria-describedby={`${ids}-hint`}
            className={FIELD}
          />
          <p id={`${ids}-hint`} className="text-sm">
            The name people use for it, such as &ldquo;Bree Taxi Rank&rdquo;. It is shown on the map.
          </p>
        </div>
        <p role="alert" className={error ? ALERT : 'sr-only'}>
          {error}
        </p>
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? 'One moment…' : 'Add the rank'}
        </button>
      </form>
    </Dialog>
  );
}
