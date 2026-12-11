// Path computation over the real M0 routes (spec §7.3.6: p95 < 1 s for 30 km or less),
// `pnpm --filter @taxi/api bench:path`. Ported from the spike's bench/run.ts.
// Replays the seeded routes r1–r3 (the owner's dots and checked reference paths, in
// prisma/seed/routes.json) through the whole-route computation the save uses, and times
// a single dot edit (the incremental legs of §7.3.7: one run of three points).
// Needs the Gauteng road import; not run on CI (r1–r3 lie outside its CBD fixture).
import type { LngLat } from '@taxi/shared';
import { createPool } from '../src/db.ts';
import { loadEnv } from '../src/env.ts';
import { warmUp } from '../src/geo/index.ts';
import { routeLegs, routeThrough, withRouting } from '../src/geo/legs.ts';
import { matchScore } from '../src/geo/testing.ts';
import { loadSeedFile } from '../src/seed.ts';

const RUNS = Number(process.env['RUNS'] ?? 10);

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
const ms = (n: number) => `${Math.round(n)} ms`;

const pool = createPool(loadEnv().databaseUrl);
await warmUp(pool, { info: () => undefined, warn: console.warn });

let failed = false;
for (const r of loadSeedFile().routes) {
  const points: LngLat[] = [r.origin, ...r.dots, r.destination];
  const reference = { type: 'LineString' as const, coordinates: r.geometry };

  const whole: number[] = [];
  let result;
  for (let i = 0; i < RUNS; i++) {
    const { result: res, timing } = await withRouting(pool, undefined, (db) => routeThrough(db, points));
    whole.push(timing.computeMs);
    result = res;
  }
  // A dot in the middle moved: its two legs are recomputed, whatever the route length.
  const mid = Math.floor(points.length / 2);
  const edit: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const { timing } = await withRouting(pool, undefined, (db) => routeLegs(db, points.slice(mid - 1, mid + 2)));
    edit.push(timing.computeMs);
  }
  whole.sort((a, b) => a - b);
  edit.sort((a, b) => a - b);

  if (result?.status !== 'ok') {
    failed = true;
    console.log(`${r.key}: FAIL, status ${result?.status}`);
    continue;
  }
  const match = await matchScore(pool, result.geometry, reference);
  const pass = match.resultInRef >= 0.95 && match.refInResult >= 0.95 && pct(whole, 95) < 1000;
  if (!pass) failed = true;
  const detours = result.legs.filter((l) => l.status === 'detour').length;
  console.log(
    `${r.key}: ${pass ? 'ok  ' : 'FAIL'} ${(result.lengthM / 1000).toFixed(1)} km, ${result.legs.length} legs, ${detours} detour` +
      ` · match ${match.resultInRef.toFixed(3)} / ${match.refInResult.toFixed(3)}` +
      ` · whole route p50 ${ms(pct(whole, 50))} p95 ${ms(pct(whole, 95))}` +
      ` · one dot edit p50 ${ms(pct(edit, 50))} p95 ${ms(pct(edit, 95))}`,
  );
}

await pool.end();
process.exitCode = failed ? 1 : 0;
