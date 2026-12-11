import { useEffect, useRef, type ReactNode } from 'react';
import type { RouteDetail } from '@taxi/shared';
import type { RouteRef } from '../map/routeHover.ts';
import { ALERT } from '../ui/classes.ts';
import { formatFare, formatHours, formatMonth } from './format.ts';
import { useRouteDetail } from './useRouteDetail.ts';

/** What the drawer shows: one route, or the routes under a tap to choose from. */
export type Selection = { kind: 'route'; routeId: string } | { kind: 'choose'; routes: RouteRef[] };

interface Props {
  selection: Selection;
  onSelect: (routeId: string) => void;
  onClose: () => void;
}

const LIST_BUTTON =
  'w-full border-2 border-flag-black bg-flag-white px-3 py-2 text-left font-bold text-flag-black shadow-[3px_3px_0_0_var(--color-flag-black)] hover:bg-flag-gold active:translate-x-0.5 active:translate-y-0.5 active:shadow-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green';

/**
 * The bottom drawer (spec §6): a route's origin → destination, hours, fare with its date,
 * and when it was last updated. Votes, status, reports and route updates arrive in M7–M8.
 * Not modal: the map stays usable. Escape or × closes it; it takes focus when it opens.
 */
export function RouteDrawer({ selection, onSelect, onClose }: Props) {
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
      className="pointer-events-auto absolute inset-x-0 bottom-0 z-10 max-h-[50dvh] overflow-y-auto border-t-[3px] border-flag-black bg-flag-white text-flag-black shadow-[0_-6px_0_0_var(--color-flag-black)] sm:inset-x-auto sm:bottom-8 sm:left-1/2 sm:w-[28rem] sm:-translate-x-1/2 sm:border-[3px] sm:shadow-[8px_8px_0_0_var(--color-flag-black)]"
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
        <RouteBody routeId={selection.routeId} headingRef={headingRef} onClose={onClose} />
      )}
    </section>
  );
}

function RouteBody({ routeId, headingRef, onClose }: { routeId: string; headingRef: React.Ref<HTMLHeadingElement>; onClose: () => void }) {
  const route = useRouteDetail(routeId);
  if (route.data) return <Details route={route.data} headingRef={headingRef} onClose={onClose} />;
  return (
    <Frame title="Route" headingRef={headingRef} onClose={onClose}>
      {route.isPending && <p aria-live="polite">Loading…</p>}
      {route.isError && <p className={ALERT}>Couldn&apos;t load this route. Try again.</p>}
      {route.data === null && <p>This route is no longer on the map.</p>}
    </Frame>
  );
}

function Details({ route, headingRef, onClose }: { route: RouteDetail; headingRef: React.Ref<HTMLHeadingElement>; onClose: () => void }) {
  const title = (
    <>
      {route.origin.name} <span aria-label="to">→</span> {route.destination.name}
    </>
  );
  return (
    <Frame title={title} headingRef={headingRef} onClose={onClose}>
      {route.nickname && <p className="-mt-2 font-bold">{route.nickname}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        <dt className="font-bold">Hours</dt>
        <dd>
          {formatHours(route.operatingStart, route.operatingEnd)}
          {route.operatingNote && <span className="block text-sm">{route.operatingNote}</span>}
        </dd>
        <dt className="font-bold">Fare</dt>
        <dd>{formatFare(route.fareCents, route.fareReportedAt)}</dd>
        <dt className="font-bold">Updated</dt>
        <dd>{formatMonth(route.updatedAt)}</dd>
      </dl>
    </Frame>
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
