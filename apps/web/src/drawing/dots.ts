// The dots of a route being drawn (spec §7.2), as pure functions. Ported from the M0
// spike's web/src/nodes.ts. There are no separate origin and destination pins: the first
// dot is the origin (A) and the last is the destination (B).
import {
  MAX_DOTS,
  roadsideLabel,
  type CreateRoute,
  type Leg,
  type LngLat,
} from '@taxi/shared';

export interface Dot {
  /** Where the dot was placed (for a rank dot, the rank's location). */
  at: LngLat;
  /** Set when the dot was placed by tapping a rank's marker (§7.2). */
  rankId?: string;
  rankName?: string;
  /** The user's name for this spot as a roadside end (§7.1.4). Used only while it is the first or last dot. */
  label?: string;
}

// ---- Editing, with undo (§7.2) ---------------------------------------------------------------

export interface Draft {
  dots: Dot[];
  /** Earlier versions of `dots`, newest last. Undo reverts the last change. */
  past: Dot[][];
}

export type DraftAction =
  | { type: 'append'; dot: Dot }
  /** Insert into leg `leg`, which runs from dots[leg] to dots[leg + 1]. */
  | { type: 'insert'; leg: number; dot: Dot }
  | { type: 'move'; index: number; at: LngLat }
  | { type: 'remove'; index: number }
  /** A label, or undefined to go back to the street name. */
  | { type: 'relabel'; index: number; label: string | undefined }
  | { type: 'undo' }
  | { type: 'clear' };

export const EMPTY_DRAFT: Draft = { dots: [], past: [] };

/** Most undo steps kept. */
const HISTORY = 500;

function change(draft: Draft, dots: Dot[]): Draft {
  return { dots, past: [...draft.past, draft.dots].slice(-HISTORY) };
}

export function draftReducer(draft: Draft, action: DraftAction): Draft {
  const { dots } = draft;
  switch (action.type) {
    case 'append':
      return dots.length >= MAX_DOTS ? draft : change(draft, [...dots, action.dot]);
    case 'insert': {
      if (dots.length >= MAX_DOTS) return draft;
      const i = Math.min(Math.max(action.leg + 1, 0), dots.length);
      return change(draft, [...dots.slice(0, i), action.dot, ...dots.slice(i)]);
    }
    case 'move':
      // A dot dragged away from its rank is an ordinary dot.
      return change(
        draft,
        dots.map((d, i) => (i === action.index ? { at: action.at, ...(d.label ? { label: d.label } : {}) } : d)),
      );
    case 'remove':
      return change(
        draft,
        dots.filter((_, i) => i !== action.index),
      );
    case 'relabel':
      return change(
        draft,
        dots.map((d, i) => {
          if (i !== action.index) return d;
          const { label: _old, ...rest } = d;
          return action.label === undefined ? rest : { ...rest, label: action.label };
        }),
      );
    case 'undo': {
      const prev = draft.past.at(-1);
      return prev ? { dots: prev, past: draft.past.slice(0, -1) } : draft;
    }
    case 'clear':
      return EMPTY_DRAFT;
  }
}

// ---- Names on the map and in messages (§7.2) -------------------------------------------------

/** The name of dot `index` of `count`: A (origin), 1, 2, …, B (destination). */
export function dotName(index: number, count: number): string {
  if (index === 0) return 'A';
  if (count >= 2 && index === count - 1) return 'B';
  return String(index);
}

export type End = 'origin' | 'destination';

/** Which end dot `index` of `count` is, if any. A single dot is not an end yet. */
export function endOf(index: number, count: number): End | null {
  if (count < 2) return null;
  if (index === 0) return 'origin';
  if (index === count - 1) return 'destination';
  return null;
}

/**
 * What an end is called (§4): a rank end by the rank's name, a roadside end by its label,
 * or else "{nearest street} roadside pickup/drop-off".
 */
export function endName(dot: Dot, end: End, street: string | null): string {
  if (dot.rankId) return dot.rankName ?? 'Rank';
  return dot.label ?? roadsideLabel(street, end);
}

// ---- Legs (§7.1.6, §7.3.7) -------------------------------------------------------------------

/** Cache key of the leg between two points as placed. */
export const legKey = (a: LngLat, b: LngLat): string => `${a[0]},${a[1]};${b[0]},${b[1]}`;

/**
 * The runs of points whose legs aren't known yet: consecutive missing legs share a run, so
 * one dot change usually asks for a single run of two or three points (§7.3.7).
 */
export function planLegRequests(points: LngLat[], has: (key: string) => boolean): LngLat[][] {
  const runs: LngLat[][] = [];
  let run: LngLat[] | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (has(legKey(a, b))) {
      run = null;
      continue;
    }
    if (run) run.push(b);
    else runs.push((run = [a, b]));
  }
  return runs;
}

/** The leg after each point but the last, or undefined while it is still being computed. */
export function legsOf(points: LngLat[], cache: ReadonlyMap<string, Leg>): (Leg | undefined)[] {
  return points.slice(1).map((b, i) => cache.get(legKey(points[i], b)));
}

/** Confirm is enabled once there are two dots and every leg has a path (§7.1.7). A detour doesn't block it. */
export function canConfirm(legs: (Leg | undefined)[]): boolean {
  return legs.length >= 1 && legs.every((l) => l !== undefined && l.status !== 'no_path');
}

export interface LegMessage {
  leg: number;
  kind: 'detour' | 'no_path';
  text: string;
}

/** One message per detour or no-path leg, naming its dots (§7.1.6). */
export function legMessages(legs: (Leg | undefined)[]): LegMessage[] {
  const count = legs.length + 1;
  return legs.flatMap((l, i): LegMessage[] => {
    if (!l || l.status === 'ok') return [];
    const between = `${dotName(i, count)} and ${dotName(i + 1, count)}`;
    if (l.status === 'no_path') {
      return [{ leg: i, kind: 'no_path', text: `No legal way between dots ${between}. Move a dot or add one.` }];
    }
    const text = `${Math.round(l.lengthM)} m of road for ${Math.round(l.straightM)} m straight between dots ${between}. If the taxi doesn't go that way, tap the leg to add a dot.`;
    return [{ leg: i, kind: 'detour', text }];
  });
}

/** The points of the request body (§7.1.9): positions and rank taps; the server does the rest. */
export function routePoints(dots: Dot[]): CreateRoute['points'] {
  return dots.map((d) => (d.rankId ? { at: d.at, rankId: d.rankId } : { at: d.at }));
}

/** The labels to send: only a roadside end that the user named. */
export function endLabels(dots: Dot[]): Pick<CreateRoute, 'originLabel' | 'destinationLabel'> {
  const first = dots[0];
  const last = dots.at(-1);
  return {
    ...(first && !first.rankId && first.label ? { originLabel: first.label } : {}),
    ...(last && dots.length >= 2 && !last.rankId && last.label ? { destinationLabel: last.label } : {}),
  };
}
