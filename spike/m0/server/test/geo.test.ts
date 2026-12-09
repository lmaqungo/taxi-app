/**
 * Integration tests against the imported Johannesburg road network.
 * Needs the spike DB running and imported:  pnpm db:up && pnpm db:import
 *
 * Synthetic paintings: take the plain shortest path between two real points,
 * paint along it like a 20 px brush at z15 (~21 m radius), then check the
 * algorithm recovers the street path, rejects a painting with a missing
 * section, and stays inside the latency budget.
 */
import { buffer } from '@turf/buffer';
import { featureCollection, lineString } from '@turf/helpers';
import { length } from '@turf/length';
import { lineSliceAlong } from '@turf/line-slice-along';
import { union } from '@turf/union';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computePath, coveredSegments, createPool, matchScore, plainShortestPath, warmUp, type LineStringGeom } from '../src/geo.ts';
import { databaseUrl } from '../src/env.ts';
import { PathParamsSchema, type LngLat, type PaintedArea } from '../src/schemas.ts';

const pool = createPool(databaseUrl());
const DEFAULTS = PathParamsSchema.parse({});
const BRUSH_RADIUS_M = 21;

type Case = { name: string; a: LngLat; b: LngLat; ref?: LineStringGeom };
const CASES: Case[] = [
  { name: 'CBD -> Hillbrow (one-way grid)', a: [28.0352, -26.201], b: [28.049, -26.189] },
  { name: 'Baragwanath -> CBD (~15 km)', a: [27.94, -26.261], b: [28.04, -26.204] },
];

function paint(line: LineStringGeom, fromKm = 0, toKm = Infinity): Feature<Polygon | MultiPolygon> {
  const ls = lineString(line.coordinates);
  const end = Math.min(toKm, length(ls, { units: 'kilometers' }));
  const piece = lineSliceAlong(ls, fromKm, end, { units: 'kilometers' });
  return buffer(piece, BRUSH_RADIUS_M, { units: 'meters', steps: 8 }) as Feature<Polygon | MultiPolygon>;
}

function areaOf(...polys: Feature<Polygon | MultiPolygon>[]): PaintedArea {
  const g = polys.length === 1 ? polys[0].geometry : union(featureCollection(polys))!.geometry;
  return g as PaintedArea;
}

beforeAll(async () => {
  await warmUp(pool);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM ways');
  expect(rows[0].n, 'ways table is empty: run pnpm db:import').toBeGreaterThan(1000);
  for (const c of CASES) {
    c.ref = (await plainShortestPath(pool, c.a, c.b)) ?? undefined;
    expect(c.ref, `no plain path for ${c.name}`).toBeTruthy();
  }
});

afterAll(() => pool.end());

describe.each(CASES)('$name', (c) => {
  it('covered segments follow the painting', async () => {
    const segs = await coveredSegments(pool, areaOf(paint(c.ref!)), DEFAULTS.coverage);
    expect(segs.length).toBeGreaterThan(3);
    for (const s of segs) expect(s.coverage).toBeGreaterThanOrEqual(DEFAULTS.coverage);
  });

  it('an honest painting snaps to the street path', async () => {
    const res = await computePath(pool, areaOf(paint(c.ref!)), c.a, c.b, DEFAULTS);
    expect(res.status).toBe('ok');
    if (res.status !== 'ok') return;
    const m = await matchScore(pool, res.geometry, c.ref!);
    expect(m.resultInRef).toBeGreaterThan(0.95);
    expect(m.refInResult).toBeGreaterThan(0.95);
    // path runs from origin to destination
    const first = res.geometry.coordinates[0];
    const last = res.geometry.coordinates.at(-1)!;
    expect(Math.hypot(first[0] - c.a[0], first[1] - c.a[1])).toBeLessThan(Math.hypot(last[0] - c.a[0], last[1] - c.a[1]));
  });

  it('corridor search (M0 experiment) finds the same path', async () => {
    const area = areaOf(paint(c.ref!));
    const corridor = await computePath(pool, area, c.a, c.b, { ...DEFAULTS, search: 'corridor', marginM: 300 });
    expect(corridor.status).toBe('ok');
    if (corridor.status !== 'ok') return;
    const m = await matchScore(pool, corridor.geometry, c.ref!);
    expect(m.resultInRef).toBeGreaterThan(0.95);
    expect(m.refInResult).toBeGreaterThan(0.95);
  });

  it("edge snap (M0 experiment): pins mid-street give a path that starts and ends at the pins", async () => {
    // Pins 40 m in from each end of the reference: mid-street, not at a junction.
    const ls = lineString(c.ref!.coordinates);
    const km = length(ls, { units: 'kilometers' });
    const a = lineSliceAlong(ls, 0, 0.04, { units: 'kilometers' }).geometry.coordinates.at(-1) as LngLat;
    const b = lineSliceAlong(ls, km - 0.04, km, { units: 'kilometers' }).geometry.coordinates[0] as LngLat;
    const metres = (p: number[], q: LngLat) => length(lineString([p, q]), { units: 'kilometers' }) * 1000;
    const area = areaOf(paint(c.ref!));
    const res = await computePath(pool, area, a, b, { ...DEFAULTS, snap: 'edge' });
    expect(res.status).toBe('ok');
    if (res.status !== 'ok') return;
    const ends = [res.geometry.coordinates[0], res.geometry.coordinates.at(-1)!];
    expect(metres(ends[0], a)).toBeLessThan(2);
    expect(metres(ends[1], b)).toBeLessThan(2);
    // The path is the reference minus the first/last 40 m.
    expect(res.lengthM / 1000).toBeGreaterThan(km - 0.09);
    expect(res.lengthM / 1000).toBeLessThan(km - 0.07);
    expect(res.unpaintedM).toBeLessThan(1);
  });

  it('a painting with the middle 30% missing is a gap (soft) / no path (hard)', async () => {
    const km = length(lineString(c.ref!.coordinates), { units: 'kilometers' });
    const area = areaOf(paint(c.ref!, 0, km * 0.35), paint(c.ref!, km * 0.65));
    const soft = await computePath(pool, area, c.a, c.b, DEFAULTS);
    expect(soft.status).toBe('gap');
    if (soft.status === 'gap') expect(soft.gaps.length).toBeGreaterThan(0);
    const hard = await computePath(pool, area, c.a, c.b, { ...DEFAULTS, mode: 'hard' });
    expect(['no_path', 'gap']).toContain(hard.status);
  });
});

describe('latency (spec §7.3.6: p95 < 1 s for paths <= 30 km)', () => {
  it('long case p95 under 1000 ms', async () => {
    const c = CASES[1];
    const area = areaOf(paint(c.ref!));
    const times: number[] = [];
    const phases: Record<string, number[]> = {};
    // 40 samples so p95 is the 38th value, not simply the slowest run.
    for (let i = 0; i < 40; i++) {
      const res = await computePath(pool, area, c.a, c.b, DEFAULTS);
      times.push(res.timingMs);
      if ('phases' in res) for (const [k, v] of Object.entries(res.phases)) (phases[k] ??= []).push(v);
    }
    const med = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)];
    console.log('phase medians', Object.entries(phases).map(([k, v]) => `${k} ${med(v).toFixed(0)}`).join(', '),
      '· area points', JSON.stringify(area).length);
    times.sort((x, y) => x - y);
    const p95 = times[Math.ceil(times.length * 0.95) - 1];
    console.log(`computePath long case: p50 ${times[20].toFixed(0)} ms, p95 ${p95.toFixed(0)} ms`);
    expect(p95).toBeLessThan(1000);
  });
});
