// The search results as one list (§8): places, then ranks, then routes. Pure, so it is unit-tested.
import type { Rank, RouteHit } from '@taxi/shared';
import type { Place } from '../api.ts';

export type SearchOption =
  | { kind: 'place'; key: string; label: string; place: Place }
  | { kind: 'rank'; key: string; label: string; rank: Rank }
  | { kind: 'route'; key: string; label: string; detail: string | null; route: RouteHit };

export const GROUP_LABELS: Record<SearchOption['kind'], string> = { place: 'Places', rank: 'Ranks', route: 'Routes' };

/** Places, ranks and routes as one list, in that order, each keeping its own order. */
export function searchOptions(places: Place[], ranks: Rank[], routes: RouteHit[]): SearchOption[] {
  return [
    ...places.map((place): SearchOption => ({ kind: 'place', key: `place:${place.id}`, label: place.name, place })),
    ...ranks.map((rank): SearchOption => ({ kind: 'rank', key: `rank:${rank.rankId}`, label: rank.name, rank })),
    ...routes.map(
      (route): SearchOption => ({ kind: 'route', key: `route:${route.routeId}`, label: route.name, detail: route.nickname, route }),
    ),
  ];
}

/** The options split into their groups, with each option's index in the whole list (for the keyboard). */
export function groupOptions(options: SearchOption[]): { kind: SearchOption['kind']; items: { option: SearchOption; index: number }[] }[] {
  const groups: { kind: SearchOption['kind']; items: { option: SearchOption; index: number }[] }[] = [];
  options.forEach((option, index) => {
    const last = groups.at(-1);
    if (last?.kind === option.kind) last.items.push({ option, index });
    else groups.push({ kind: option.kind, items: [{ option, index }] });
  });
  return groups;
}

/** The next active option for an arrow key: wraps around; -1 means none. */
export function moveActive(active: number, count: number, step: 1 | -1): number {
  if (count === 0) return -1;
  if (active < 0) return step === 1 ? 0 : count - 1;
  return (active + step + count) % count;
}
