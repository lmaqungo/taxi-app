import { describe, expect, it } from 'vitest';
import { MAX_DOTS, type Leg, type LngLat } from '@taxi/shared';
import {
  EMPTY_DRAFT,
  canConfirm,
  dotName,
  draftReducer,
  endLabels,
  endName,
  endOf,
  legKey,
  legMessages,
  legsOf,
  planLegRequests,
  routePoints,
  type Draft,
  type DraftAction,
  type Dot,
} from './dots.ts';

const p = (n: number): LngLat => [28 + n / 100, -26.2];
const d = (n: number): Dot => ({ at: p(n) });
const RANK = '5eed0001-0000-4000-8000-000000000001';
const run = (...actions: DraftAction[]): Draft => actions.reduce(draftReducer, EMPTY_DRAFT);
const add = (...ns: number[]) => ns.map((n): DraftAction => ({ type: 'append', dot: d(n) }));

const leg = (status: Leg['status'], lengthM = 100, straightM = 90): Leg => ({
  from: p(0),
  to: p(1),
  fromStreet: null,
  toStreet: null,
  status,
  lengthM,
  straightM,
  geometry: status === 'no_path' ? null : { type: 'LineString', coordinates: [p(0), p(1)] },
});

describe('draftReducer (§7.2)', () => {
  it('appends dots in order', () => {
    expect(run(...add(1, 2, 3)).dots).toEqual([d(1), d(2), d(3)]);
  });

  it('inserts into the tapped leg', () => {
    // Legs of [1, 2, 3]: leg 0 is 1→2, leg 1 is 2→3.
    expect(run(...add(1, 2, 3), { type: 'insert', leg: 0, dot: d(9) }).dots).toEqual([d(1), d(9), d(2), d(3)]);
    expect(run(...add(1, 2, 3), { type: 'insert', leg: 1, dot: d(9) }).dots).toEqual([d(1), d(2), d(9), d(3)]);
  });

  it('moves a dot, and a rank dot dragged away becomes an ordinary dot', () => {
    const rankDot: Dot = { at: p(1), rankId: RANK, rankName: 'Bree' };
    const s = run({ type: 'append', dot: rankDot }, ...add(2), { type: 'move', index: 0, at: p(7) });
    expect(s.dots).toEqual([d(7), d(2)]);
  });

  it('keeps a label when its dot moves', () => {
    const s = run(...add(1, 2), { type: 'relabel', index: 0, label: 'Corner shop' }, { type: 'move', index: 0, at: p(5) });
    expect(s.dots[0]).toEqual({ at: p(5), label: 'Corner shop' });
  });

  it('removes a dot', () => {
    expect(run(...add(1, 2, 3), { type: 'remove', index: 1 }).dots).toEqual([d(1), d(3)]);
  });

  it('relabels and un-labels an end', () => {
    const s = run(...add(1, 2), { type: 'relabel', index: 1, label: 'Clinic' });
    expect(s.dots[1]).toEqual({ at: p(2), label: 'Clinic' });
    expect(draftReducer(s, { type: 'relabel', index: 1, label: undefined }).dots[1]).toEqual(d(2));
  });

  it('undoes each change in turn: add, insert, move, delete and relabel', () => {
    const steps: DraftAction[] = [
      ...add(1, 2),
      { type: 'insert', leg: 0, dot: d(5) },
      { type: 'move', index: 2, at: p(8) },
      { type: 'remove', index: 0 },
      { type: 'relabel', index: 0, label: 'X' },
    ];
    let s = run(...steps);
    const seen: Dot[][] = [];
    while (s.past.length) {
      s = draftReducer(s, { type: 'undo' });
      seen.push(s.dots);
    }
    expect(seen).toEqual([
      [d(5), d(8)],
      [d(1), d(5), d(8)],
      [d(1), d(5), d(2)],
      [d(1), d(2)],
      [d(1)],
      [],
    ]);
    expect(draftReducer(s, { type: 'undo' })).toBe(s); // nothing left to undo
  });

  it('clears the dots and the history', () => {
    expect(run(...add(1, 2), { type: 'clear' })).toEqual(EMPTY_DRAFT);
  });

  it(`stops at ${MAX_DOTS} dots`, () => {
    const full = run(...Array.from({ length: MAX_DOTS }, (_, i): DraftAction => ({ type: 'append', dot: d(i) })));
    expect(draftReducer(full, { type: 'append', dot: d(999) })).toBe(full);
    expect(draftReducer(full, { type: 'insert', leg: 0, dot: d(999) })).toBe(full);
  });
});

describe('names', () => {
  it('names dots A, 1, 2, …, B', () => {
    expect([0, 1, 2, 3].map((i) => dotName(i, 4))).toEqual(['A', '1', '2', 'B']);
    expect(dotName(0, 1)).toBe('A');
  });

  it('knows the ends once there are two dots', () => {
    expect(endOf(0, 1)).toBeNull();
    expect([0, 1, 2].map((i) => endOf(i, 3))).toEqual(['origin', null, 'destination']);
  });

  it('names an end after its rank, its label, or its street', () => {
    expect(endName({ at: p(1), rankId: RANK, rankName: 'Bree' }, 'origin', 'Main Rd')).toBe('Bree');
    expect(endName({ at: p(1), label: 'Corner shop' }, 'origin', 'Main Rd')).toBe('Corner shop');
    expect(endName(d(1), 'origin', 'Main Rd')).toBe('Main Rd roadside pickup');
    expect(endName(d(1), 'destination', null)).toBe('Roadside drop-off');
  });
});

describe('planLegRequests (§7.3.7)', () => {
  const points = [p(1), p(2), p(3), p(4), p(5)];
  const having = (...pairs: [number, number][]) => {
    const keys = new Set(pairs.map(([a, b]) => legKey(p(a), p(b))));
    return (k: string) => keys.has(k);
  };

  it('asks for the whole route when nothing is known', () => {
    expect(planLegRequests(points, () => false)).toEqual([points]);
  });

  it('asks for nothing when every leg is known', () => {
    expect(planLegRequests(points, () => true)).toEqual([]);
  });

  it('asks only for the legs next to a moved dot', () => {
    // Dot 3 moved: legs 2→3 and 3→4 are new.
    expect(planLegRequests(points, having([1, 2], [4, 5]))).toEqual([[p(2), p(3), p(4)]]);
  });

  it('asks for the last leg after an append, and separate runs when needed', () => {
    expect(planLegRequests(points, having([1, 2], [2, 3], [3, 4]))).toEqual([[p(4), p(5)]]);
    expect(planLegRequests(points, having([2, 3], [3, 4]))).toEqual([[p(1), p(2)], [p(4), p(5)]]);
  });

  it('needs two points', () => {
    expect(planLegRequests([p(1)], () => false)).toEqual([]);
  });
});

describe('legs, confirm and messages', () => {
  const points = [p(1), p(2), p(3)];

  it('looks legs up by their two points', () => {
    const cache = new Map([[legKey(p(1), p(2)), leg('ok')]]);
    expect(legsOf(points, cache)).toEqual([leg('ok'), undefined]);
  });

  it('enables confirm once every leg has a path; a detour does not block it (§7.1.7)', () => {
    expect(canConfirm([])).toBe(false);
    expect(canConfirm([leg('ok'), undefined])).toBe(false);
    expect(canConfirm([leg('ok'), leg('detour')])).toBe(true);
    expect(canConfirm([leg('ok'), leg('no_path')])).toBe(false);
  });

  it('explains detour and no-path legs, naming their dots', () => {
    expect(legMessages([leg('ok'), leg('detour', 714.4, 484.2), leg('no_path')])).toEqual([
      {
        leg: 1,
        kind: 'detour',
        text: "714 m of road for 484 m straight between dots 1 and 2. If the taxi doesn't go that way, tap the leg to add a dot.",
      },
      { leg: 2, kind: 'no_path', text: 'No legal way between dots 2 and B. Move a dot or add one.' },
    ]);
  });
});

describe('the request body', () => {
  it('sends positions and rank taps', () => {
    expect(routePoints([{ at: p(1), rankId: RANK, rankName: 'Bree', label: 'x' }, d(2)])).toEqual([
      { at: p(1), rankId: RANK },
      { at: p(2) },
    ]);
  });

  it('sends the labels of roadside ends only', () => {
    expect(endLabels([{ at: p(1), label: 'Corner' }, { at: p(2), label: 'Middle' }, { at: p(3), label: 'Clinic' }])).toEqual({
      originLabel: 'Corner',
      destinationLabel: 'Clinic',
    });
    expect(endLabels([{ at: p(1), rankId: RANK, label: 'x' }, d(2)])).toEqual({});
    expect(endLabels([{ at: p(1), label: 'Only' }])).toEqual({ originLabel: 'Only' });
  });
});
