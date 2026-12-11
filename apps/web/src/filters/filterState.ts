// What the map's filters are set to (spec §8), with the names of the chosen ranks so the
// chips and the panel can show them. Pure, so it is unit-tested.
import { NO_FILTERS, operatingAt, sastMinutes, type RouteFilters, type RouteProperties } from '@taxi/shared';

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
}

export const EMPTY_FILTERS: FilterState = {
  atRank: null,
  destinationRank: null,
  operatingNow: false,
  maxFareCents: null,
  updatedWithinDays: null,
};

export function toRouteFilters(f: FilterState): RouteFilters {
  return {
    ...NO_FILTERS,
    rankId: f.atRank?.rankId ?? null,
    destinationRankId: f.destinationRank?.rankId ?? null,
    operatingNow: f.operatingNow,
    maxFareCents: f.maxFareCents,
    updatedWithinDays: f.updatedWithinDays,
  };
}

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
