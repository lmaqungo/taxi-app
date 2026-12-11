import { describe, expect, it } from 'vitest';
import { distinctRoutes, nearestPointOnLines, tagLines } from './routeHover.ts';

describe('nearestPointOnLines', () => {
  it('drops the point onto the nearest segment', () => {
    const line = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ];
    expect(nearestPointOnLines([line], { x: 40, y: 8 })).toEqual({ x: 40, y: 0 });
    expect(nearestPointOnLines([line], { x: 108, y: 60 })).toEqual({ x: 100, y: 60 });
  });

  it('clamps to the ends of a segment', () => {
    expect(nearestPointOnLines([[{ x: 0, y: 0 }, { x: 10, y: 0 }]], { x: -5, y: 3 })).toEqual({ x: 0, y: 0 });
  });

  it('picks the nearest of several lines, and copes with single points and nothing', () => {
    const far = [{ x: 0, y: 50 }, { x: 100, y: 50 }];
    const near = [{ x: 0, y: 10 }, { x: 100, y: 10 }];
    expect(nearestPointOnLines([far, near], { x: 30, y: 0 })).toEqual({ x: 30, y: 10 });
    expect(nearestPointOnLines([[{ x: 3, y: 4 }]], { x: 0, y: 0 })).toEqual({ x: 3, y: 4 });
    expect(nearestPointOnLines([], { x: 0, y: 0 })).toBeNull();
  });
});

describe('distinctRoutes', () => {
  it('keeps each route once, in order, ignoring features without an id', () => {
    const f = (routeId: unknown, name?: unknown) => ({ properties: { routeId, name } });
    expect(distinctRoutes([f('a', 'A → B'), f('b', 'C → D'), f('a', 'A → B'), f(undefined)])).toEqual([
      { routeId: 'a', name: 'A → B' },
      { routeId: 'b', name: 'C → D' },
    ]);
  });
});

describe('tagLines', () => {
  it('shows up to three names, then counts the rest', () => {
    expect(tagLines(['A'])).toEqual(['A']);
    expect(tagLines(['A', 'B', 'C'])).toEqual(['A', 'B', 'C']);
    expect(tagLines(['A', 'B', 'C', 'D', 'E'])).toEqual(['A', 'B', 'C', '+2 more']);
  });
});
