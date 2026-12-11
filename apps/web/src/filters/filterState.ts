// What the map's filters are set to (spec §8), with the names of the chosen ranks so the
// chips and the panel can show them. Pure, so it is unit-tested.
import {
  NO_FILTERS,
  ROUTE_STATUSES,
  operatingAt,
  sastMinutes,
  type RouteFilters,
  type RouteProperties,
  type RouteStatus,
} from '@taxi/shared';

export interface RankRef {
  rankId: string;
  name: string;
}

export interface FilterState {
  /** Routes that start or end at this rank: chosen in search. */
  atRank: RankRef | null;
  destinationRank: RankRef | null;
  operatingNow: boolean;
  maxFareCents: number | null;
  updatedWithinDays: RouteFilters['updatedWithinDays'];
  /** The statuses shown; "hide new routes" takes 'new' out (§8). */
  statuses: readonly RouteStatus[];
}

export const EMPTY_FILTERS: FilterState = {
  atRank: null,
  destinationRank: null,
  operatingNow: false,
  maxFareCents: null,
  updatedWithinDays: null,
  statuses: ROUTE_STATUSES,
};

export function toRouteFilters(f: FilterState): RouteFilters {
  return {
    ...NO_FILTERS,
    rankId: f.atRank?.rankId ?? null,
    destinationRankId: f.destinationRank?.rankId ?? null,
    operatingNow: f.operatingNow,
    maxFareCents: f.maxFareCents,
    updatedWithinDays: f.updatedWithinDays,
    statuses: f.statuses,
  };
}

/** Shows or hides routes of one status, keeping the statuses in their usual order. */
export function withStatus(f: FilterState, status: RouteStatus, shown: boolean): FilterState {
  return { ...f, statuses: ROUTE_STATUSES.filter((s) => (s === status ? shown : f.statuses.includes(s))) };
}

/** "Hide new routes" (§8): the same setting as the status filter's "new" box. */
export const hidesNew = (f: FilterState): boolean => !f.statuses.includes('new');
export const setHideNew = (f: FilterState, hide: boolean): FilterState => withStatus(f, 'new', !hide);

/** The panel's filters cleared; the rank chosen in search stays (it has its own chip). */
export function clearPanel(f: FilterState): FilterState {
  return { ...EMPTY_FILTERS, atRank: f.atRank };
}

/**
 * With "operating now" on (§8): how many of the shown routes are running and how many
 * have unknown hours (those stay on the map, labelled by this count).
 */
export function operatingCounts(routes: RouteProperties[], now: Date): { running: number; unknown: number } {
  const minutes = sastMinutes(now);
  let running = 0;
  let unknown = 0;
  for (const r of routes) {
    const state = operatingAt(r.operatingStart, r.operatingEnd, minutes);
    if (state === 'running') running++;
    else if (state === 'unknown') unknown++;
  }
  return { running, unknown };
}
