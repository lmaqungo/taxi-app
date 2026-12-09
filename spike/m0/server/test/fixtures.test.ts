/**
 * Acceptance check for M0 "done when": every recorded human painting in
 * spike/m0/fixtures gives the expected result at the chosen thresholds
 * (PathParamsSchema defaults), and "ok" paintings match the route's reference.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { computePath, createPool, matchScore } from '../src/geo.ts';
import { databaseUrl } from '../src/env.ts';
import { loadFixtures } from '../src/fixtures.ts';
import { PathParamsSchema } from '../src/schemas.ts';

const { fixtures, references } = loadFixtures();
const pool = createPool(databaseUrl());
const CHOSEN = PathParamsSchema.parse({});
afterAll(() => pool.end());

describe.runIf(fixtures.length > 0)('recorded fixtures at chosen thresholds', () => {
  it.each(fixtures.map((f) => [f.file, f] as const))('%s', async (_file, f) => {
    const res = await computePath(pool, f.area, f.origin, f.destination, CHOSEN);
    expect(res.status).toBe(f.expect);
    if (f.expect === 'ok' && res.status === 'ok') {
      const ref = references.get(f.routeId);
      expect(ref, `missing ${f.routeId}.reference.json`).toBeTruthy();
      const m = await matchScore(pool, res.geometry, ref!.geometry);
      expect(m.resultInRef).toBeGreaterThanOrEqual(0.95);
      expect(m.refInResult).toBeGreaterThanOrEqual(0.95);
      expect(res.timingMs).toBeLessThan(1000);
    }
  });
});

it.skipIf(fixtures.length > 0)('no recorded fixtures yet (paint them in the spike page)', () => {});
