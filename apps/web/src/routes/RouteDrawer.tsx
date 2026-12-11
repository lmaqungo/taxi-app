import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { RouteDetail, RouteStatus, SubmissionView } from '@taxi/shared';
import { AuthDialog, type AuthMode } from '../account/AuthDialog.tsx';
import { authClient } from '../account/authClient.ts';
import type { RouteRef } from '../map/routeHover.ts';
import { ALERT, SECONDARY } from '../ui/classes.ts';
import { formatDay, formatFare, formatHours, formatMonth } from './format.ts';
import { useRouteDetail } from './useRouteDetail.ts';
import { useViewedVersion } from './useViewedVersion.ts';
import { VoteButtons } from './VoteButtons.tsx';

/** What the drawer shows: one route, or the routes under a tap to choose from. */
export type Selection = { kind: 'route'; routeId: string } | { kind: 'choose'; routes: RouteRef[] };

interface Props {
  selection: Selection;
  onSelect: (routeId: string) => void;
  onClose: () => void;
  /** The version being looked at (null: the current one), previewed on the map. */
  viewingId: string | null;
  onView: (submissionId: string | null) => void;
  /** "Suggest a route update" (§7.4.1), signed in. */
  onSuggestUpdate: (route: RouteDetail) => void;
}

const LIST_BUTTON =
  'w-full border-2 border-flag-black bg-flag-white px-3 py-2 text-left font-bold text-flag-black shadow-[3px_3px_0_0_var(--color-flag-black)] hover:bg-flag-gold active:translate-x-0.5 active:translate-y-0.5 active:shadow-none aria-pressed:bg-flag-gold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green';

/** Status in words and line style, not colour alone (§10). */
const STATUS: Record<RouteStatus, { label: string; hint: string; className: string }> = {
  confirmed: { label: 'Confirmed', hint: 'Enough people say this route is right.', className: 'bg-flag-green text-flag-white' },
  contested: { label: 'Contested', hint: 'People disagree about which version is right.', className: 'bg-flag-gold text-flag-black' },
  new: { label: 'New', hint: 'Not many votes yet.', className: 'bg-flag-white text-flag-black' },
};

/**
 * The bottom drawer (spec §6): a route's origin → destination, status, hours, fare with its
 * date, votes, and "Suggest a route update". While a review round is open it toggles between
 * the current version and the pending updates; the version history lists former versions.
 * The version chosen is previewed on the map. Not modal: the map stays usable. Escape or ×
 * closes it; it takes focus when it opens.
 */
export function RouteDrawer({ selection, onSelect, onClose, viewingId, onView, onSuggestUpdate }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const key = selection.kind === 'route' ? selection.routeId : selection.routes.map((r) => r.routeId).join();

  useEffect(() => headingRef.current?.focus(), [key]);

  // Escape closes the drawer wherever focus is (often on the map, after a tap), unless a
  // dialog is open: Escape then closes the dialog.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <section
      aria-labelledby="route-drawer-title"
      className="pointer-events-auto absolute inset-x-0 bottom-0 z-10 max-h-[60dvh] overflow-y-auto border-t-[3px] border-flag-black bg-flag-white text-flag-black shadow-[0_-6px_0_0_var(--color-flag-black)] sm:inset-x-auto sm:bottom-8 sm:left-1/2 sm:max-h-[70dvh] sm:w-[28rem] sm:-translate-x-1/2 sm:border-[3px] sm:shadow-[8px_8px_0_0_var(--color-flag-black)]"
    >
      {selection.kind === 'choose' ? (
        <Frame title="Routes here" headingRef={headingRef} onClose={onClose}>
          <ul className="flex flex-col gap-2">
            {selection.routes.map((r) => (
              <li key={r.routeId}>
                <button type="button" onClick={() => onSelect(r.routeId)} className={LIST_BUTTON}>
                  {r.name}
                </button>
              </li>
            ))}
          </ul>
        </Frame>
      ) : (
        <RouteBody
          routeId={selection.routeId}
          headingRef={headingRef}
          onClose={onClose}
          viewingId={viewingId}
          onView={onView}
          onSuggestUpdate={onSuggestUpdate}
        />
      )}
    </section>
  );
}

interface BodyProps {
  routeId: string;
  headingRef: React.Ref<HTMLHeadingElement>;
  onClose: () => void;
  viewingId: string | null;
  onView: (submissionId: string | null) => void;
  onSuggestUpdate: (route: RouteDetail) => void;
}

function RouteBody({ routeId, headingRef, onClose, ...rest }: BodyProps) {
  const route = useRouteDetail(routeId);
  if (route.data) return <Details route={route.data} headingRef={headingRef} onClose={onClose} {...rest} />;
  return (
    <Frame title="Route" headingRef={headingRef} onClose={onClose}>
      {route.isPending && <p aria-live="polite">Loading…</p>}
      {route.isError && <p className={ALERT}>Couldn&apos;t load this route. Try again.</p>}
      {route.data === null && <p>This route is no longer on the map.</p>}
    </Frame>
  );
}

function Details({ route, headingRef, onClose, viewingId, onView, onSuggestUpdate }: Omit<BodyProps, 'routeId'> & { route: RouteDetail }) {
  const { data: session } = authClient.useSession();
  const [auth, setAuth] = useState<AuthMode | null>(null);
  const viewed = useViewedVersion(route, viewingId);
  const status = STATUS[route.status];
  const title = (
    <>
      {route.current.origin.name} <span aria-label="to">→</span> {route.current.destination.name}
    </>
  );

  return (
    <Frame title={title} headingRef={headingRef} onClose={onClose}>
      <div className="-mt-2 flex flex-wrap items-center gap-2">
        <span className={`border-2 border-flag-black px-2 py-0.5 text-sm font-black ${status.className}`}>{status.label}</span>
        <span className="text-sm">{status.hint}</span>
      </div>

      {route.round && <RoundPicker route={route} viewingId={viewed?.kind === 'live' ? viewed.submission.submissionId : null} onView={onView} />}

      {viewed?.kind === 'history' && (
        <div className={`${ALERT} flex flex-wrap items-center justify-between gap-2 font-normal`}>
          <p>
            <strong>Former version.</strong> It can&apos;t be voted on.
          </p>
          <button type="button" onClick={() => onView(null)} className="font-bold underline underline-offset-2">
            Back to the current version
          </button>
        </div>
      )}

      {viewed?.kind === 'live' && (
        <>
          <Version submission={viewed.submission} updatedAt={viewed.submission.state === 'current' ? route.updatedAt : null} />
          <VoteButtons submission={viewed.submission} inRound={route.round !== null} onNeedAccount={() => setAuth('logIn')} />
        </>
      )}
      {viewed?.kind === 'history' &&
        (viewed.submission ? <Version submission={viewed.submission} updatedAt={null} /> : <p aria-live="polite">Loading…</p>)}

      <button type="button" onClick={() => (session ? onSuggestUpdate(route) : setAuth('logIn'))} className={SECONDARY}>
        Suggest a route update
      </button>

      {route.history.length > 0 && (
        <details className="border-t-2 border-flag-black pt-3">
          <summary className="cursor-pointer font-bold">Version history ({route.history.length})</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {route.history.map((h) => (
              <li key={h.submissionId}>
                <button
                  type="button"
                  aria-pressed={viewingId === h.submissionId}
                  onClick={() => onView(viewingId === h.submissionId ? null : h.submissionId)}
                  className={LIST_BUTTON}
                >
                  {formatDay(h.createdAt)} by {h.authorName}
                  <span className="block text-sm font-normal">Replaced {formatDay(h.replacedAt)} · tap to preview</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {auth && <AuthDialog mode={auth} onModeChange={setAuth} onClose={() => setAuth(null)} />}
    </Frame>
  );
}

/** While a round is open (rule 7): when it closes, and a toggle between the versions in it. */
function RoundPicker({ route, viewingId, onView }: { route: RouteDetail; viewingId: string | null; onView: (id: string | null) => void }) {
  const name = useId();
  const versions = [route.current, ...route.pending];
  return (
    <fieldset className="flex flex-col gap-2 border-2 border-flag-black p-3">
      <legend className="px-1 font-bold">Review until {formatDay(route.round!.endsAt)}</legend>
      <p className="text-sm">Vote for the version that matches the taxi. The one with the most votes in this review wins.</p>
      {versions.map((v, i) => (
        <label key={v.submissionId} className="flex items-center gap-3">
          <input
            type="radio"
            name={name}
            checked={(viewingId ?? route.current.submissionId) === v.submissionId}
            onChange={() => onView(i === 0 ? null : v.submissionId)}
            className="size-5 accent-flag-green"
          />
          <span>
            <span className="font-bold">{i === 0 ? 'Current version' : `Update by ${v.authorName}`}</span>
            {i > 0 && v.name !== route.current.name && <span className="block text-sm">{v.name}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** One version's details. `updatedAt` is set for the current version (§8 "updated"). */
function Version({ submission, updatedAt }: { submission: SubmissionView; updatedAt: string | null }) {
  return (
    <div className="flex flex-col gap-2">
      {submission.nickname && <p className="font-bold">{submission.nickname}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        {submission.state !== 'current' && (
          <>
            <dt className="font-bold">Route</dt>
            <dd>{submission.name}</dd>
          </>
        )}
        <dt className="font-bold">Hours</dt>
        <dd>
          {formatHours(submission.operatingStart, submission.operatingEnd)}
          {submission.operatingNote && <span className="block text-sm">{submission.operatingNote}</span>}
        </dd>
        <dt className="font-bold">Fare</dt>
        <dd>{formatFare(submission.fareCents, submission.fareReportedAt)}</dd>
        {updatedAt ? (
          <>
            <dt className="font-bold">Updated</dt>
            <dd>{formatMonth(updatedAt)}</dd>
          </>
        ) : (
          <>
            <dt className="font-bold">Added</dt>
            <dd>
              {formatDay(submission.createdAt)} by {submission.authorName}
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

function Frame({
  title,
  headingRef,
  onClose,
  children,
}: {
  title: ReactNode;
  headingRef: React.Ref<HTMLHeadingElement>;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <h2
          id="route-drawer-title"
          ref={headingRef}
          tabIndex={-1}
          className="text-xl font-black outline-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green"
        >
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close route details"
          className="grid size-10 shrink-0 place-items-center border-2 border-flag-black text-xl font-black focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green"
        >
          ×
        </button>
      </div>
      {children}
    </div>
  );
}
