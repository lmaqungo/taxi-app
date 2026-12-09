/**
 * Threshold sweep (M0 step 5): replays every recorded fixture across a grid of
 * §7.3 parameters and reports pass rate, match and latency per parameter set.
 *   pnpm bench                     (from spike/m0) full grid, 3 timing runs each
 *   GRID=chosen RUNS=20 pnpm bench  only the PathParamsSchema defaults, 20 runs (final latency)
 * Writes spike/m0/bench-results.json for FINDINGS.md.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { computeNodeRoute, computePath, createPool, matchScore, warmUp } from '../src/geo.ts';
import { databaseUrl } from '../src/env.ts';
import { loadFixtures, type Effort } from '../src/fixtures.ts';
import type { LngLat } from '../src/schemas.ts';
import { PathParamsSchema, type PathParams } from '../src/schemas.ts';

const RUNS = Number(process.env.RUNS ?? 3);
const SEARCH: Pick<PathParams, 'search' | 'marginM' | 'snap'>[] = [
  { search: 'bbox', marginM: 500, snap: 'vertex' }, // spec as written
  { search: 'bbox', marginM: 500, snap: 'edge' },
  { search: 'corridor', marginM: 300, snap: 'edge' },
];
const GRID: PathParams[] = [];
if (process.env.GRID === 'chosen') GRID.push(PathParamsSchema.parse({}));
else
  for (const s of SEARCH)
    for (const coverage of [0.5, 0.6, 0.7])
      for (const gapTolerance of [0.1, 0.15, 0.2]) {
        for (const penalty of [5, 20, 50]) GRID.push({ coverage, penalty, gapTolerance, mode: 'soft', ...s });
        GRID.push({ coverage, penalty: 1, gapTolerance, mode: 'hard', ...s });
      }

const pct = (sorted: number[], p: number) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
const label = (p: PathParams) =>
  `${p.search}/${p.marginM}/${p.snap} ${p.mode} cov=${p.coverage} pen=${p.mode === 'hard' ? '-' : p.penalty} gap=${p.gapTolerance}`;

async function main() {
  const { fixtures, dots, references } = loadFixtures();
  if (fixtures.length === 0 && dots.length === 0) {
    console.log('No fixtures in spike/m0/fixtures yet. Export some from the paint page first.');
    return;
  }
  const pool = createPool(databaseUrl());
  await warmUp(pool);
  const results = [];
  for (const params of fixtures.length ? GRID : []) {
    const times: number[] = [];
    const cases = [];
    for (const f of fixtures) {
      let res = await computePath(pool, f.area, f.origin, f.destination, params);
      for (let i = 1; i < RUNS; i++) {
        times.push(res.timingMs);
        res = await computePath(pool, f.area, f.origin, f.destination, params);
      }
      times.push(res.timingMs);
      let match: { resultInRef: number; refInResult: number } | null = null;
      const ref = references.get(f.routeId);
      if (res.status === 'ok' && ref) match = await matchScore(pool, res.geometry, ref.geometry);
      const pass =
        res.status === f.expect &&
        (f.expect !== 'ok' || (match !== null && match.resultInRef >= 0.95 && match.refInResult >= 0.95));
      cases.push({
        file: f.file,
        expect: f.expect,
        status: res.status,
        unpaintedShare: 'unpaintedShare' in res ? res.unpaintedShare : null,
        match,
        pass,
      });
    }
    times.sort((a, b) => a - b);
    const row = { params, label: label(params), passed: cases.filter((c) => c.pass).length, total: cases.length, p50: pct(times, 0.5), p95: pct(times, 0.95), cases };
    results.push(row);
    console.log(`${row.label.padEnd(60)} pass ${row.passed}/${row.total}  p50 ${row.p50.toFixed(0)} ms  p95 ${row.p95.toFixed(0)} ms`);
    for (const c of cases.filter((x) => !x.pass))
      console.log(`    FAIL ${c.file}: got ${c.status} (unpainted ${c.unpaintedShare === null ? '-' : (c.unpaintedShare * 100).toFixed(1) + '%'}, match ${c.match ? `${c.match.resultInRef.toFixed(3)}/${c.match.refInResult.toFixed(3)}` : '-'})`);
  }

  // ---- Dots mode: replay each recording with its own settings ----------------------------------
  type DotCase = {
    file: string; routeId: string; status: string; pass: boolean; times: number[]; effort: Effort;
    match: { resultInRef: number; refInResult: number } | null; legs: number; detourLegs: number;
  };
  const dotCases: DotCase[] = [];
  for (const f of dots) {
    const points = [f.origin, ...f.nodes, f.destination].filter((p): p is LngLat => p !== null);
    const times: number[] = [];
    let res = await computeNodeRoute(pool, points, f.params);
    times.push(res.timingMs);
    for (let i = 1; i < RUNS; i++) times.push((res = await computeNodeRoute(pool, points, f.params)).timingMs);
    const ref = references.get(f.routeId);
    const match = res.geometry && ref ? await matchScore(pool, res.geometry, ref.geometry) : null;
    const pass = res.status === 'ok' && match !== null && match.resultInRef >= 0.95 && match.refInResult >= 0.95;
    dotCases.push({
      file: f.file, routeId: f.routeId, status: res.status, match, pass, times, effort: f.effort,
      legs: res.legs.length, detourLegs: res.legs.filter((l) => l.status === 'detour').length,
    });
    if (!pass)
      console.log(`    DOTS FAIL ${f.file}: got ${res.status}, match ${match ? `${match.resultInRef.toFixed(3)}/${match.refInResult.toFixed(3)}` : '-'}`);
  }

  // ---- Brush vs Dots, per route -----------------------------------------------------------------
  // Brush uses its best parameter row (most passes, then lowest p95); Dots uses what was recorded.
  const best = [...results].sort((a, b) => b.passed - a.passed || a.p95 - b.p95)[0];
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
  const effortText = (es: (Effort | undefined)[]) => {
    const e = es.filter((x): x is Effort => !!x);
    if (!e.length) return 'effort -';
    return `${(avg(e.map((x) => x.elapsedMs)) / 1000).toFixed(0)} s, ${avg(e.map((x) => x.inputs)).toFixed(1)} inputs, ${avg(e.map((x) => x.undos + x.edits)).toFixed(1)} fixes`;
  };
  const routeIds = [...new Set([...fixtures.map((f) => f.routeId), ...dots.map((d) => d.routeId)])].sort();
  const comparison = routeIds.map((routeId) => {
    const bCases = (best?.cases ?? []).filter((c) => fixtures.find((f) => f.file === c.file)?.routeId === routeId && c.expect === 'ok');
    const bEffort = fixtures.filter((f) => f.routeId === routeId && f.expect === 'ok').map((f) => f.effort);
    const dCases = dotCases.filter((c) => c.routeId === routeId);
    const dTimes = dCases.flatMap((c) => c.times).sort((a, b) => a - b);
    return {
      routeId,
      brush: { passed: bCases.filter((c) => c.pass).length, total: bCases.length, effort: effortText(bEffort) },
      dots: {
        passed: dCases.filter((c) => c.pass).length, total: dCases.length,
        p95: dTimes.length ? pct(dTimes, 0.95) : null, effort: effortText(dCases.map((c) => c.effort)),
      },
    };
  });
  if (comparison.length) {
    console.log(`
Brush vs Dots (brush at its best row: ${best?.label ?? '-'}, p95 ${best ? best.p95.toFixed(0) : '-'} ms)`);
    for (const c of comparison)
      console.log(
        `  ${c.routeId.padEnd(4)} brush ${c.brush.passed}/${c.brush.total} (${c.brush.effort})` +
          `  |  dots ${c.dots.passed}/${c.dots.total}, p95 ${c.dots.p95 === null ? '-' : c.dots.p95.toFixed(0) + ' ms'} (${c.dots.effort})`,
      );
  }

  await pool.end();
  const out = fileURLToPath(new URL('../../bench-results.json', import.meta.url));
  writeFileSync(out, JSON.stringify({ runAt: new Date().toISOString(), runs: RUNS, results, dots: dotCases, comparison }, null, 2));
  console.log(`\nWrote ${out}`);
}

void main();
