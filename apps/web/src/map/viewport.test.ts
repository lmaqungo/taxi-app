import { describe, expect, it } from 'vitest';
import { BboxSchema, COVERAGE_BBOX, MAX_BBOX_SPAN_DEG, type Bbox } from '@taxi/shared';
import { FETCH_GRID_DEG, contains, coverageMaxBounds, fetchBbox, needsFetch } from './viewport.ts';

const onGrid = (x: number) => Math.abs(x / FETCH_GRID_DEG - Math.round(x / FETCH_GRID_DEG)) < 1e-9;

describe('fetchBbox', () => {
  const view: Bbox = [27.93, -26.07, 28.01, -26.01]; // about a z13 view of the seed area

  it('pads the view by half its size on each side and snaps outwards to the grid', () => {
    const box = fetchBbox(view);
    expect(contains(box, [27.89, -26.1, 28.05, -25.98])).toBe(true); // the padded view
    expect(box.every(onGrid)).toBe(true);
    expect(box).toEqual([27.85, -26.1, 28.05, -25.95]);
  });

  it('gives the same box for small pans that cross no grid line, so the query key repeats', () => {
    const a: Bbox = [27.932, -26.068, 28.002, -26.012];
    const panned: Bbox = [27.933, -26.067, 28.003, -26.011];
    expect(fetchBbox(panned)).toEqual(fetchBbox(a));
  });

  it('stays within the API cap for very large views', () => {
    const huge: Bbox = [25, -28, 29, -24.5]; // 4° x 3.5°
    const box = fetchBbox(huge);
    expect(BboxSchema.safeParse(box).success).toBe(true);
    expect(box[2] - box[0]).toBeLessThanOrEqual(MAX_BBOX_SPAN_DEG);
  });

  it('stays on the globe', () => {
    const box = fetchBbox([179, 88, 179.9, 89.9]);
    expect(box[2]).toBe(180);
    expect(box[3]).toBe(90);
  });
});

describe('needsFetch', () => {
  const last: Bbox = [27.85, -26.1, 28.05, -25.95];

  it('fetches the first time', () => {
    expect(needsFetch([27.9, -26.05, 28, -26], null)).toBe(true);
  });

  it('does not fetch while the view stays inside the fetched box, including zooming in', () => {
    expect(needsFetch([27.9, -26.05, 28, -26], last)).toBe(false);
    expect(needsFetch([27.95, -26.03, 27.96, -26.02], last)).toBe(false);
  });

  it('fetches when the view leaves the box, by panning or zooming out', () => {
    expect(needsFetch([28.0, -26.05, 28.1, -26], last)).toBe(true);
    expect(needsFetch([27.8, -26.2, 28.1, -25.9], last)).toBe(true);
  });
});

describe('coverageMaxBounds', () => {
  it('is the covered region grown by the margin', () => {
    const [[w, s], [e, n]] = coverageMaxBounds();
    expect([w, s, e, n]).toEqual([27, -27.07, 29.25, -24.96]);
    expect(contains([w, s, e, n], COVERAGE_BBOX)).toBe(true);
  });
});
