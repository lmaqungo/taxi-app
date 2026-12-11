import { describe, expect, it } from 'vitest';
import { MAX_BBOX_SPAN_DEG } from './limits.ts';
import { RanksResponseSchema, RoutesResponseSchema, ViewportQuerySchema, formatBbox } from './viewport.ts';

const parse = (bbox: unknown) => ViewportQuerySchema.safeParse({ bbox });

describe('ViewportQuerySchema', () => {
  it('parses "west,south,east,north" into numbers', () => {
    expect(parse('27.9,-26.1,28.1,-25.9')).toEqual({ success: true, data: { bbox: [27.9, -26.1, 28.1, -25.9] } });
  });

  it('round-trips with formatBbox', () => {
    const bbox = [27.95, -26.05, 28, -26] as [number, number, number, number];
    expect(parse(formatBbox(bbox)).data?.bbox).toEqual(bbox);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['three numbers', '27.9,-26.1,28.1'],
    ['five numbers', '27.9,-26.1,28.1,-25.9,1'],
    ['not numbers', 'a,b,c,d'],
    ['a malformed number', '27.9.1,-26.1,28.1,-25.9'],
    ['repeated', ['27.9,-26.1,28.1,-25.9', '27.9,-26.1,28.1,-25.9']],
  ])('rejects a bbox that is %s', (_label, bbox) => {
    expect(parse(bbox).success).toBe(false);
  });

  it('rejects west ≥ east and south ≥ north', () => {
    expect(parse('28.1,-26.1,27.9,-25.9').success).toBe(false);
    expect(parse('27.9,-25.9,28.1,-26.1').success).toBe(false);
    expect(parse('27.9,-26,27.9,-25.9').success).toBe(false);
  });

  it('rejects positions off the globe', () => {
    expect(parse('-181,-26.1,-179,-25.9').success).toBe(false);
    expect(parse('27.9,-91,28.1,-89').success).toBe(false);
  });

  it(`accepts sides up to ${MAX_BBOX_SPAN_DEG}° and rejects larger ones`, () => {
    expect(parse(`26,-28,${26 + MAX_BBOX_SPAN_DEG},${-28 + MAX_BBOX_SPAN_DEG}`).success).toBe(true);
    expect(parse(`26,-28,${26.01 + MAX_BBOX_SPAN_DEG},-26`).success).toBe(false);
    expect(parse(`26,-28,27,${-27.99 + MAX_BBOX_SPAN_DEG}`).success).toBe(false);
  });
});

const ROUTE_ID = '019b0a6e-0000-7000-8000-000000000001';
const SUBMISSION_ID = '019b0a6e-0000-7000-8000-000000000002';

describe('RoutesResponseSchema', () => {
  const route = {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [[27.92, -26.04], [27.94, -26.06]] },
    properties: {
      routeId: ROUTE_ID,
      submissionId: SUBMISSION_ID,
      name: 'Cosmo City → Northgate Mall',
      originRankId: null,
      destinationRankId: '5eed0001-0000-4000-8000-000000000001',
      operatingStart: '05:00',
      operatingEnd: null,
      fareCents: 1800,
      updatedAt: '2026-12-11T10:00:00.000+00:00',
      status: 'new',
    },
  };

  it('accepts a FeatureCollection of route lines', () => {
    expect(RoutesResponseSchema.safeParse({ type: 'FeatureCollection', features: [route] }).success).toBe(true);
    expect(RoutesResponseSchema.safeParse({ type: 'FeatureCollection', features: [] }).success).toBe(true);
  });

  it('rejects a line with one point, or missing ids', () => {
    const onePoint = { ...route, geometry: { type: 'LineString', coordinates: [[27.92, -26.04]] } };
    const noIds = { ...route, properties: {} };
    expect(RoutesResponseSchema.safeParse({ type: 'FeatureCollection', features: [onePoint] }).success).toBe(false);
    expect(RoutesResponseSchema.safeParse({ type: 'FeatureCollection', features: [noIds] }).success).toBe(false);
  });
});

describe('RanksResponseSchema', () => {
  it('accepts a FeatureCollection of named rank points', () => {
    const rank = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [28.006, -26.018] },
      properties: { rankId: ROUTE_ID, name: 'Fourways Mall' },
    };
    expect(RanksResponseSchema.safeParse({ type: 'FeatureCollection', features: [rank] }).success).toBe(true);
    const unnamed = { ...rank, properties: { rankId: ROUTE_ID } };
    expect(RanksResponseSchema.safeParse({ type: 'FeatureCollection', features: [unnamed] }).success).toBe(false);
  });
});
