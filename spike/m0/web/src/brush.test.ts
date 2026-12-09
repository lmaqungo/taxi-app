import { describe, expect, it } from 'vitest';
import {
  BRUSH_DEFAULT_PX,
  BRUSH_MAX_PX,
  BRUSH_MIN_PX,
  chaikin,
  clampWidth,
  metresPerPixel,
  rdp,
  smoothStroke,
  thin,
  type Pt,
} from './brush';

describe('clampWidth', () => {
  it('clamps to 12–40 px and defaults to 20 for junk', () => {
    expect(clampWidth(5)).toBe(BRUSH_MIN_PX);
    expect(clampWidth(100)).toBe(BRUSH_MAX_PX);
    expect(clampWidth(25.4)).toBe(25);
    expect(clampWidth(Number.NaN)).toBe(BRUSH_DEFAULT_PX);
    expect(BRUSH_DEFAULT_PX).toBe(20);
  });
});

describe('thin', () => {
  it('drops points closer than the spacing but keeps both endpoints', () => {
    const pts: Pt[] = [[0, 0], [1, 0], [2, 0], [3, 0], [3.5, 0], [7, 0], [7.2, 0]];
    expect(thin(pts, 3)).toEqual([[0, 0], [3, 0], [7, 0], [7.2, 0]]);
  });
  it('leaves tiny strokes alone', () => {
    expect(thin([[1, 1]])).toEqual([[1, 1]]);
  });
});

describe('rdp', () => {
  it('collapses collinear points to the endpoints', () => {
    const pts: Pt[] = Array.from({ length: 20 }, (_, i) => [i, 2 * i]);
    expect(rdp(pts, 0.5)).toEqual([[0, 0], [19, 38]]);
  });
  it('keeps a real corner', () => {
    const pts: Pt[] = [[0, 0], [5, 0], [10, 0], [10, 5], [10, 10]];
    expect(rdp(pts, 1)).toEqual([[0, 0], [10, 0], [10, 10]]);
  });
});

describe('chaikin', () => {
  it('preserves endpoints and cuts corners', () => {
    const out = chaikin([[0, 0], [10, 0], [10, 10]], 1);
    expect(out[0]).toEqual([0, 0]);
    expect(out[out.length - 1]).toEqual([10, 10]);
    expect(out).toContainEqual([7.5, 0]);
    expect(out).toContainEqual([10, 2.5]);
    expect(out).not.toContainEqual([10, 0]); // the sharp corner is gone
  });
});

describe('smoothStroke', () => {
  it('turns jittery input into a stroke with no sharp turns', () => {
    const raw: Pt[] = Array.from({ length: 200 }, (_, i) => [i, (i % 2) * 1.5 + (i > 100 ? i - 100 : 0)]);
    const out = smoothStroke(raw);
    expect(out[0]).toEqual(raw[0]);
    expect(out[out.length - 1]).toEqual(raw[raw.length - 1]);
    // max turning angle between consecutive segments stays well below a hard corner
    let maxTurn = 0;
    for (let i = 1; i < out.length - 1; i++) {
      const a = Math.atan2(out[i][1] - out[i - 1][1], out[i][0] - out[i - 1][0]);
      const b = Math.atan2(out[i + 1][1] - out[i][1], out[i + 1][0] - out[i][0]);
      maxTurn = Math.max(maxTurn, Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))));
    }
    expect(maxTurn).toBeLessThan(Math.PI / 4);
  });
});

describe('metresPerPixel', () => {
  it('matches the web-mercator ground resolution for 512 px tiles', () => {
    expect(metresPerPixel(0, 0)).toBeCloseTo(78271.517, 2);
    // Johannesburg at z15: ~2.14 m/px, so a 20 px brush is ~43 m wide
    expect(metresPerPixel(-26.2, 15)).toBeCloseTo(2.14, 2);
    expect(metresPerPixel(-26.2, 16)).toBeCloseTo(metresPerPixel(-26.2, 15) / 2, 10);
  });
});
