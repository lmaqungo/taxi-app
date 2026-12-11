import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { RANK_NAME_MAX, RankNameSchema, type RankDetail } from '@taxi/shared';
import { authClient } from '../account/authClient.ts';
import { deleteRank, fetchRank, renameRank, type RankChangeResult } from '../api.ts';
import { ALERT, DANGER, FIELD, PRIMARY, SECONDARY } from '../ui/classes.ts';
import { Dialog } from '../ui/Dialog.tsx';

const routes = (n: number) => (n === 1 ? '1 route' : `${n} routes`);

interface Props {
  rankId: string;
  onClose: () => void;
  /** Opens a route's drawer (from the list of routes at this rank). */
  onOpenRoute: (routeId: string) => void;
}

/**
 * The rank dialog (spec §6, §7.6), opened by tapping a rank marker with no drawing tool
 * active: the routes whose current version starts or ends here, and for registered users
 * rename and delete.
 */
export function RankDialog({ rankId, onClose, onOpenRoute }: Props) {
  const rank = useQuery({
    queryKey: ['ranks', 'detail', rankId],
    queryFn: ({ signal }) => fetchRank(rankId, fetch, signal),
    staleTime: 0,
  });
  const title = rank.data?.name ?? 'Rank';

  return (
    <Dialog title={title} onClose={onClose}>
      {rank.isPending && <p aria-live="polite">Loading…</p>}
      {rank.isError && <p className={ALERT}>Couldn&apos;t load this rank. Try again.</p>}
      {rank.data === null && <p>This rank is no longer on the map.</p>}
      {rank.data && <RankRoutes rank={rank.data} onOpenRoute={onOpenRoute} />}
      {rank.data && <RankBody rank={rank.data} onClose={onClose} />}
    </Dialog>
  );
}

function RankRoutes({ rank, onOpenRoute }: { rank: RankDetail; onOpenRoute: (routeId: string) => void }) {
  if (rank.routes.length === 0) return <p>No routes start or end here yet.</p>;
  return (
    <section aria-labelledby={`routes-${rank.rankId}`} className="flex flex-col gap-2">
      <h3 id={`routes-${rank.rankId}`} className="font-bold">
        Routes from and to here
      </h3>
      <ul className="flex max-h-60 flex-col gap-2 overflow-y-auto p-1">
        {rank.routes.map((r) => (
          <li key={r.routeId}>
            <button type="button" onClick={() => onOpenRoute(r.routeId)} className={`${SECONDARY} text-left`}>
              {r.name}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RankBody({ rank, onClose }: { rank: RankDetail; onClose: () => void }) {
  const ids = useId();
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  /** Runs a change; on success, refreshes the map's ranks and closes. */
  async function change(run: () => Promise<RankChangeResult>) {
    setError(null);
    setBusy(true);
    try {
      const result = await run();
      if (result.kind === 'refused') return setError(result.message);
      // The map's rank layer and nearby lists are under the 'ranks' key. This dialog's own
      // query is left out: it is closing, and a deleted rank would only refetch as a 404.
      const own = ['ranks', 'detail', rank.rankId];
      await queryClient.invalidateQueries({
        queryKey: ['ranks'],
        predicate: (q) => q.queryKey.length !== own.length || q.queryKey.some((k, i) => k !== own[i]),
      });
      queryClient.removeQueries({ queryKey: own, exact: true });
      onClose();
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = RankNameSchema.safeParse(new FormData(event.currentTarget).get('name') ?? '');
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the name');
    if (parsed.data === rank.name) return onClose();
    void change(() => renameRank(rank.rankId, parsed.data));
  }

  if (!session) {
    return (
      <>
        <p className="text-sm">Log in to rename or delete this rank.</p>
      </>
    );
  }

  return (
    <>
      <form noValidate onSubmit={rename} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-name`} className="font-bold">
            Rank name
          </label>
          <input
            id={`${ids}-name`}
            name="name"
            defaultValue={rank.name}
            maxLength={RANK_NAME_MAX}
            required
            autoComplete="off"
            className={FIELD}
          />
        </div>
        <button type="submit" disabled={busy} className={PRIMARY}>
          Save name
        </button>
      </form>

      <p role="alert" className={error ? ALERT : 'sr-only'}>
        {error}
      </p>

      <div className="flex flex-col gap-2 border-t-2 border-flag-black pt-4">
        {rank.routeCount > 0 ? (
          <p className="text-sm">Used by {routes(rank.routeCount)}, so it can&apos;t be deleted.</p>
        ) : confirmDelete ? (
          <>
            <p className="font-bold">Delete {rank.name}? It leaves the map for everyone.</p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void change(() => deleteRank(rank.rankId))}
              className={DANGER}
            >
              Yes, delete it
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)} className={SECONDARY}>
              Keep it
            </button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)} className={SECONDARY}>
            Delete rank
          </button>
        )}
      </div>
    </>
  );
}
