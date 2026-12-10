import { describe, expect, it } from 'vitest';
import { LngLatSchema, PointSchema } from './geo.ts';

describe('LngLatSchema', () => {
  it('accepts a Johannesburg CBD position in [lng, lat] order', () => {
    expect(LngLatSchema.parse([28.0473, -26.2041])).toEqual([28.0473, -26.2041]);
  });

  it('rejects the same position in [lat, lng] order', () => {
    expect(LngLatSchema.safeParse([-26.2041, 28.0473]).success).toBe(false);
  });

  it.each([
    ['west of SA', [15.9, -26]],
    ['east of SA', [33.1, -26]],
    ['north of SA', [28, -21.9]],
    ['south of SA', [28, -35.1]],
  ])('rejects a position %s', (_label, position) => {
    expect(LngLatSchema.safeParse(position).success).toBe(false);
  });

  it('accepts the bounds themselves', () => {
    expect(LngLatSchema.safeParse([16, -35]).success).toBe(true);
    expect(LngLatSchema.safeParse([33, -22]).success).toBe(true);
  });

  it('rejects anything that is not exactly two numbers', () => {
    expect(LngLatSchema.safeParse([28]).success).toBe(false);
    expect(LngLatSchema.safeParse([28, -26, 0]).success).toBe(false);
    expect(LngLatSchema.safeParse(['28', '-26']).success).toBe(false);
  });
});

describe('PointSchema', () => {
  it('accepts a GeoJSON Point', () => {
    expect(PointSchema.safeParse({ type: 'Point', coordinates: [28.05, -26.2] }).success).toBe(true);
  });

  it('rejects other geometry types', () => {
    expect(PointSchema.safeParse({ type: 'LineString', coordinates: [28.05, -26.2] }).success).toBe(false);
  });
});
