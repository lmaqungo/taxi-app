import { describe, expect, it } from 'vitest';
import { appendDot, insertDot, moveDot, pointLabel, removeDot, routePoints } from './nodes';
import type { LngLat } from './paint';

const A: LngLat = [28.0, -26.2];
const B: LngLat = [28.1, -26.1];
const d = (n: number): LngLat => [28 + n / 100, -26.2];

describe('route points', () => {
  it('puts A first and B last when present', () => {
    expect(routePoints(A, [d(1), d(2)], B)).toEqual({ points: [A, d(1), d(2), B], dotOffset: 1 });
    expect(routePoints(null, [d(1)], null)).toEqual({ points: [d(1)], dotOffset: 0 });
  });
});

describe('editing dots', () => {
  const dots = [d(1), d(2), d(3)];

  it('appends, moves and removes without mutating', () => {
    expect(appendDot(dots, d(4))).toEqual([d(1), d(2), d(3), d(4)]);
    expect(moveDot(dots, 1, d(9))).toEqual([d(1), d(9), d(3)]);
    expect(removeDot(dots, 0)).toEqual([d(2), d(3)]);
    expect(dots).toEqual([d(1), d(2), d(3)]);
  });

  it('inserts into the tapped leg', () => {
    // With A: points = [A, 1, 2, 3, B]; leg 0 is A->1, leg 2 is 2->3, leg 3 is 3->B.
    expect(insertDot(dots, 0, 1, d(0))).toEqual([d(0), d(1), d(2), d(3)]);
    expect(insertDot(dots, 2, 1, d(5))).toEqual([d(1), d(2), d(5), d(3)]);
    expect(insertDot(dots, 3, 1, d(7))).toEqual([d(1), d(2), d(3), d(7)]);
    // Without A: points = [1, 2, 3]; leg 0 is 1->2.
    expect(insertDot(dots, 0, 0, d(5))).toEqual([d(1), d(5), d(2), d(3)]);
  });
});

describe('labels', () => {
  it('names points A, 1..n, B', () => {
    expect([0, 1, 2, 3].map((i) => pointLabel(i, 4, true, true))).toEqual(['A', '1', '2', 'B']);
    expect([0, 1].map((i) => pointLabel(i, 2, false, false))).toEqual(['1', '2']);
  });
});
