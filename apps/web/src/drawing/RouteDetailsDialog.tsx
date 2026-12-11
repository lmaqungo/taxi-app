import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { FARE_MAX_CENTS, NICKNAME_MAX, OPERATING_NOTE_MAX, CreateRouteSchema, type CreateRoute } from '@taxi/shared';
import { formatRand } from '../routes/format.ts';
import { ALERT, FIELD, PRIMARY } from '../ui/classes.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { parseRands } from './format.ts';

/** Details to start the form with: a route update's are those of the current version (§7.4.3). */
export type RouteDetailsDefaults = Pick<CreateRoute, 'nickname' | 'operatingStart' | 'operatingEnd' | 'operatingNote' | 'fareCents'>;

interface Props {
  /** The points and end labels of the drawn route. */
  route: Pick<CreateRoute, 'points' | 'originLabel' | 'destinationLabel'>;
  /** A new route or a route update: the dialog's wording. */
  kind: 'route' | 'update';
  defaults?: RouteDetailsDefaults;
  /**
   * Saves the body: resolves to the server's refusal, or to what to do once saved (run after
   * the map's data is refreshed).
   */
  save: (body: CreateRoute) => Promise<{ refused: string } | { done: () => void }>;
  onClose: () => void;
}

/** "" -> absent: every detail is optional (§7.1.8). */
const text = (form: FormData, name: string): string | undefined => {
  const v = form.get(name);
  return typeof v === 'string' && v.trim() !== '' ? v : undefined;
};

/**
 * The details form after confirm (§7.1.8–9, §7.4.3): nickname, operating times, operating
 * note and fare, all optional. Saving sends the points; the server computes the path.
 */
export function RouteDetailsDialog({ route, kind, defaults = {}, save, onClose }: Props) {
  const ids = useId();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    const fare = text(form, 'fare');
    const fareCents = fare === undefined ? undefined : parseRands(fare);
    if (fareCents === null) return setError(`Enter the fare in rand, up to R${FARE_MAX_CENTS / 100}, such as 18 or 18.50.`);
    const body = {
      ...route,
      nickname: text(form, 'nickname'),
      operatingStart: text(form, 'start'),
      operatingEnd: text(form, 'end'),
      operatingNote: text(form, 'note'),
      fareCents,
    };
    const parsed = CreateRouteSchema.safeParse(body);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the details.');

    setBusy(true);
    try {
      const outcome = await save(parsed.data);
      if ('refused' in outcome) return setError(outcome.refused);
      // The map's routes and the drawer are under the 'routes' key: the change shows at once.
      await queryClient.invalidateQueries({ queryKey: ['routes'] });
      outcome.done();
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={kind === 'update' ? 'About this update' : 'About this route'} onClose={onClose}>
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <p className="text-sm">
          {kind === 'update' ? "These are the current version's details. Change what is wrong. " : ''}
          Everything here is optional. Leave out what you don&apos;t know.
        </p>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-nickname`} className="font-bold">
            Nickname
          </label>
          <input id={`${ids}-nickname`} name="nickname" defaultValue={defaults.nickname ?? ''} maxLength={NICKNAME_MAX} autoComplete="off" placeholder="via Main Reef Rd" className={FIELD} />
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="font-bold">Operating hours</legend>
          <div className="flex items-center gap-2">
            <label htmlFor={`${ids}-start`} className="sr-only">
              From
            </label>
            <input id={`${ids}-start`} name="start" type="time" defaultValue={defaults.operatingStart ?? ''} className={FIELD} />
            <span aria-hidden="true">to</span>
            <label htmlFor={`${ids}-end`} className="sr-only">
              To
            </label>
            <input id={`${ids}-end`} name="end" type="time" defaultValue={defaults.operatingEnd ?? ''} className={FIELD} />
          </div>
          <p className="text-sm">An end time before the start time means the route runs overnight.</p>
        </fieldset>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-note`} className="font-bold">
            Note on the hours
          </label>
          <input id={`${ids}-note`} name="note" defaultValue={defaults.operatingNote ?? ''} maxLength={OPERATING_NOTE_MAX} autoComplete="off" placeholder="weekdays only" className={FIELD} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-fare`} className="font-bold">
            Fare (rand)
          </label>
          <input id={`${ids}-fare`} name="fare"
            defaultValue={defaults.fareCents ? formatRand(defaults.fareCents).slice(1) : ''}
            inputMode="decimal"
            autoComplete="off"
            placeholder="18" className={FIELD} />
        </div>
        <p role="alert" className={error ? ALERT : 'sr-only'}>
          {error}
        </p>
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? 'Saving…' : kind === 'update' ? 'Save the update' : 'Save the route'}
        </button>
      </form>
    </Dialog>
  );
}
