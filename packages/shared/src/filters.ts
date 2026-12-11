// Route filters (spec §8), applied in the browser to the routes of the viewport.
import type { UpdatedWithinDays } from './limits.ts';
import { ROUTE_STATUSES, type RouteStatus } from './votes.ts';

/** The feature properties the filters read (GET /api/routes). */
export interface FilterableRoute {
  originRankId: string | null;
  destinationRankId: string | null;
  operatingStart: string | null;
  operatingEnd: string | null;
  fareCents: number | null;
  updatedAt: string;
  status: RouteStatus;
}

export interface RouteFilters {
  /** Routes that start or end at this rank (chosen in search, §8). */
  rankId: string | null;
  /** Routes that end at this rank. */
  destinationRankId: string | null;
  /** Routes running now; routes with unknown hours are kept (§8). */
  operatingNow: boolean;
  /** Routes with a known fare of at most this many cents (§8 [S]: unknown fares are left out). */
  maxFareCents: number | null;
  /** Routes whose current version became current within this many days. */
  updatedWithinDays: UpdatedWithinDays | null;
  /**
   * The statuses shown (§8); all three by default. "Hide new routes" is the same setting:
   * it takes 'new' out of this list.
   */
  statuses: readonly RouteStatus[];
}

export const NO_FILTERS: RouteFilters = {
  rankId: null,
  destinationRankId: null,
  operatingNow: false,
  maxFareCents: null,
  updatedWithinDays: null,
  statuses: ROUTE_STATUSES,
};

/** True when the status filter shows fewer than all three statuses. */
export function statusFiltered(f: Pick<RouteFilters, 'statuses'>): boolean {
  return ROUTE_STATUSES.some((s) => !f.statuses.includes(s));
}

/**
 * How many filters of the filter panel are set (the rank from search has its own chip).
 * The status filter counts once, however many statuses are hidden.
 */
export function panelFilterCount(f: RouteFilters): number {
  return [
    f.destinationRankId !== null,
    f.operatingNow,
    f.maxFareCents !== null,
    f.updatedWithinDays !== null,
    statusFiltered(f),
  ].filter(Boolean).length;
}

/** Minutes since midnight of an "HH:MM" time. */
export function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h! * 60 + m!;
}

/** Minutes since midnight in South Africa (SAST, UTC+2 all year: no daylight saving). */
export function sastMinutes(now: Date): number {
  return (((now.getUTCHours() + 2) % 24) * 60 + now.getUTCMinutes()) % (24 * 60);
}

export type Operating = 'running' | 'stopped' | 'unknown';

/**
 * Whether a route runs at `minutes` past midnight SAST (§8). Both times are needed, else
 * unknown. Times are not clamped: end before start runs overnight (rule 12); start equal
 * to end runs all day (§8 [S]). The end time itself is outside the hours.
 */
export function operatingAt(start: string | null, end: string | null, minutes: number): Operating {
  if (start === null || end === null) return 'unknown';
  const s = minutesOf(start);
  const e = minutesOf(end);
  if (s === e) return 'running';
  const running = s < e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
  return running ? 'running' : 'stopped';
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when a route passes every filter that is set (§8). */
export function matchesFilters(r: FilterableRoute, f: RouteFilters, now: Date): boolean {
  if (f.rankId !== null && r.originRankId !== f.rankId && r.destinationRankId !== f.rankId) return false;
  if (f.destinationRankId !== null && r.destinationRankId !== f.destinationRankId) return false;
  if (f.operatingNow && operatingAt(r.operatingStart, r.operatingEnd, sastMinutes(now)) === 'stopped') return false;
  if (f.maxFareCents !== null && (r.fareCents === null || r.fareCents > f.maxFareCents)) return false;
  if (f.updatedWithinDays !== null && Date.parse(r.updatedAt) < now.getTime() - f.updatedWithinDays * DAY_MS) return false;
  if (!f.statuses.includes(r.status)) return false;
  return true;
}
