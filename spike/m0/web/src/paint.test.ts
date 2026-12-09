import { describe, expect, it } from 'vitest';
import { metresPerPixel } from './brush';
import { createAreaCache, paintedArea, strokeRadiusM, strokeToPolygon, type Stroke } from './paint';

const CBD = { lng: 28.0436, lat: -26.2023 };
// ~1 m in degrees at this latitude
const dLng = 1 / (111_320 * Math.cos((CBD.lat * Math.PI) / 180));

const stroke = (x0: number, x1: number, widthPx = 20, zoom = 15): Stroke => ({
  coordinates: [[CBD.lng + x0 * dLng, CBD.lat], [CBD.lng + x1 * dLng, CBD.lat]],
  widthPx,
  zoom,
});

describe('stroke -> polygon', () => {
  it('buffers by half the screen width converted to metres', () => {
    const s = stroke(0, 200);
    expect(strokeRadiusM(s)).toBeCloseTo(10 * metresPerPixel(CBD.lat, 15), 6);
    const poly = strokeToPolygon(s)!;
    expect(poly.geometry.type).toBe('Polygon');
    const ys = (poly.geometry.coordinates as number[][][])[0].map((c) => c[1]);
    const halfWidthM = ((Math.max(...ys) - Math.min(...ys)) * 111_320) / 2;
    expect(halfWidthM).toBeGreaterThan(strokeRadiusM(s) * 0.95);
    expect(halfWidthM).toBeLessThan(strokeRadiusM(s) * 1.05);
  });

  it('handles a single tap as a dot', () => {
    const s: Stroke = { coordinates: [[CBD.lng, CBD.lat]], widthPx: 20, zoom: 15 };
    expect(strokeToPolygon(s)?.geometry.type).toBe('Polygon');
  });
});

describe('paintedArea', () => {
  it('is null with no strokes', () => {
    expect(paintedArea([])).toBeNull();
  });
  it('merges overlapping strokes into one polygon', () => {
    expect(paintedArea([stroke(0, 200), stroke(150, 400)])?.type).toBe('Polygon');
  });
  it('keeps disjoint strokes as a MultiPolygon', () => {
    const area = paintedArea([stroke(0, 100), stroke(500, 600)]);
    expect(area?.type).toBe('MultiPolygon');
    expect(area!.coordinates.length).toBe(2);
  });
});

describe('createAreaCache', () => {
  it('matches a full union, reuses prefixes on undo, and resets on clear', () => {
    const area = createAreaCache();
    const a = stroke(0, 200);
    const b = stroke(150, 400); // overlaps a
    const c = stroke(2000, 2200); // separate
    const ab = area([a, b]);
    expect(ab?.type).toBe('Polygon');
    expect(ab).toEqual(area([a, b])); // cached: same result object
    const abc = area([a, b, c]);
    expect(abc?.type).toBe('MultiPolygon');
    expect(paintedArea([a, b, c])?.type).toBe('MultiPolygon');
    expect(area([a, b])).toBe(ab); // undo returns the cached prefix
    expect(area([])).toBeNull();
  });
});
