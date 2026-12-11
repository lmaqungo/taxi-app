import { describe, expect, it } from 'vitest';
import { COVERAGE_BBOX, isCovered } from './coverage.ts';
import { LngLatSchema } from './geo.ts';
import { BboxSchema } from './viewport.ts';

describe('COVERAGE_BBOX', () => {
  it('is a valid bbox inside South Africa', () => {
    expect(BboxSchema.safeParse(COVERAGE_BBOX).success).toBe(true);
    expect(LngLatSchema.safeParse([COVERAGE_BBOX[0], COVERAGE_BBOX[1]]).success).toBe(true);
    expect(LngLatSchema.safeParse([COVERAGE_BBOX[2], COVERAGE_BBOX[3]]).success).toBe(true);
  });
});

describe('isCovered', () => {
  it.each([
    ['Johannesburg CBD', [28.0473, -26.2041]],
    ['Pretoria', [28.1881, -25.7461]],
    ['Fourways Mall rank (seed)', [28.006221, -26.01759]],
  ])('covers %s', (_label, position) => {
    expect(isCovered(position as [number, number])).toBe(true);
  });

  it.each([
    ['eMalahleni (Witbank)', [29.2333, -25.8713]],
    ['Bela-Bela', [28.2933, -24.8846]],
    ['Klerksdorp', [26.6646, -26.8521]],
    ['Durban', [31.0218, -29.8587]],
  ])('does not cover %s', (_label, position) => {
    expect(isCovered(position as [number, number])).toBe(false);
  });
});
