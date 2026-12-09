/**
 * Dots mode (M0 experiment) against the imported Johannesburg road network.
 * Needs the spike DB running and imported:  pnpm db:up && pnpm db:import
 */
import { lineString } from '@turf/helpers';
import { length } from '@turf/length';
import { lineSliceAlong } from '@turf/line-slice-along';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeNodeRoute, createPool, matchScore, plainShortestPath, warmUp, type LineStringGeom } from '../src/geo.ts';
import { databaseUrl } from '../src/env.ts';
import { NodeParamsSchema, NodeRouteRequestSchema, type LngLat } from '../src/schemas.ts';

const pool = createPool(databaseUrl());
const P = NodeParamsSchema.parse({});
let ref: LineStringGeom;

const at = (line: LineStringGeom, km: number): LngLat =>
  lineSliceAlong(lineString(line.coordinates), 0, km, { units: 'kilometers' }).geometry.coordinates.at(-1) as LngLat;
const metres = (p: number[], q: number[]) => length(lineString([p, q]), { units: 'kilometers' }) * 1000;

beforeAll(async () => {
  await warmUp(pool);
  ref = (await plainShortestPath(pool, [27.94, -26.261], [28.04, -26.204]))!; // Baragwanath -> CBD, ~15 km
  expect(ref).toBeTruthy();
});
afterAll(() => pool.end());

describe('dots along a known route', () => {
  it('dots every ~500 m reproduce the route, ending at mid-street A and B, under 1 s', async () => {
    const km = length(lineString(ref.coordinates), { units: 'kilometers' });
    const pts: LngLat[] = [at(ref, 0.04)];
    for (let d = 0.5; d < km - 0.3; d += 0.5) pts.push(at(ref, d));
    pts.push(at(ref, km - 0.04));

    const res = await computeNodeRoute(pool, pts, P);
    expect(res.status).toBe('ok');
    expect(res.legs).toHaveLength(pts.length - 1);
    expect(res.legs.filter((l) => l.status === 'no_path')).toEqual([]);
    // 'detour' is only a hint: this route has a motorway ramp loop where the real road is
    // 2x the straight line between two dots, and it gets flagged although it is correct.
    expect(res.legs.filter((l) => l.status === 'detour').length).toBeLessThanOrEqual(2);
    expect(res.timingMs).toBeLessThan(1000);

    const g = res.geometry!;
    expect(metres(g.coordinates[0], pts[0])).toBeLessThan(2);
    expect(metres(g.coordinates.at(-1)!, pts.at(-1)!)).toBeLessThan(2);
    const m = await matchScore(pool, g, ref);
    expect(m.resultInRef).toBeGreaterThan(0.95);
    expect(m.refInResult).toBeGreaterThan(0.95);
  });

  it('routes from A through the dots before B is placed', async () => {
    const res = await computeNodeRoute(pool, [at(ref, 0.04), at(ref, 0.6), at(ref, 1.2)], P);
    expect(res.status).toBe('ok');
    expect(res.legs.map((l) => [l.from, l.to])).toEqual([[0, 1], [1, 2]]);
  });

  it('ignores a dot that lands on the same spot as the previous one', async () => {
    const a = at(ref, 0.04);
    const res = await computeNodeRoute(pool, [a, a, at(ref, 0.6)], P);
    expect(res.status).toBe('ok');
    expect(res.legs).toHaveLength(1);
  });
});

describe('one-way streets', () => {
  // Albertina Sisulu Road in the CBD is one-way eastbound (osm2pgrouting: reverse_cost < 0).
  const east: LngLat = [28.0460, -26.20424];
  const west: LngLat = [28.0435, -26.20455];

  it('eastbound leg follows the street', async () => {
    const res = await computeNodeRoute(pool, [west, east], P);
    expect(res.legs[0].status).toBe('ok');
    expect(res.legs[0].lengthM).toBeLessThan(res.legs[0].straightM * 1.1);
  });

  it('westbound leg (against the one-way) is flagged as a detour', async () => {
    const res = await computeNodeRoute(pool, [east, west], P);
    expect(res.legs[0].status).toBe('detour');
    expect(res.status).toBe('ok'); // a detour is a warning, not a failure
  });
});

describe('request validation (what /api/route-nodes answers 400 to)', () => {
  it('rejects bad input', () => {
    expect(NodeRouteRequestSchema.safeParse({ nodes: [] }).success).toBe(false); // no origin
    expect(NodeRouteRequestSchema.safeParse({ origin: [0, 0] }).success).toBe(false); // outside SA
    const many = Array.from({ length: 301 }, () => [28.04, -26.2]);
    expect(NodeRouteRequestSchema.safeParse({ origin: [28.04, -26.2], nodes: many }).success).toBe(false);
    expect(NodeRouteRequestSchema.safeParse({ origin: [28.04, -26.2], params: { detourRatio: 0.5 } }).success).toBe(false);
  });

  it('fills defaults', () => {
    const r = NodeRouteRequestSchema.parse({ origin: [28.04, -26.2] });
    expect(r).toMatchObject({ nodes: [], destination: null, params: { marginM: 300, detourRatio: 1.4 } });
  });
});
