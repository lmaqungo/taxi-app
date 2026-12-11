// Viewport fetch latency (spec §10: p95 < 500 ms), `pnpm --filter @taxi/api bench:viewport`.
// Adds synthetic routes (copies of the seeded r1–r3 moved around Johannesburg), times
// GET /api/routes over HTTP at random z11–z15 viewports, then deletes what it added.
// Not run on CI: timings on shared runners say little.
import type { AddressInfo } from 'node:net';
import { MAX_BBOX_SPAN_DEG, RoutesResponseSchema, type Bbox } from '@taxi/shared';
import { createApp } from '../src/app.ts';
import { createAuth } from '../src/auth.ts';
import { createPool, createPrisma } from '../src/db.ts';
import { loadEnv } from '../src/env.ts';
import { deleteRoutes, insertSyntheticRoutes } from '../src/geo/seed.ts';
import { warmUp } from '../src/geo/index.ts';
import { seed } from '../src/seed.ts';

const SYNTHETIC_ROUTES = Number(process.env['ROUTES'] ?? 100);
const REQUESTS = Number(process.env['REQUESTS'] ?? 200);
const JHB: Bbox = [27.6, -26.55, 28.3, -25.85]; // the road import's default bbox
const SCREEN = { width: 1280, height: 800 }; // px
const BENCH_USER = { id: 'bench-user', name: 'Bench', email: 'bench@seed.invalid' };

/** The box the web app requests for a screen at `zoom`: the view padded by half on each side (apps/web viewport.ts). */
function requestBox(center: [number, number], zoom: number): Bbox {
  const degPerPx = 360 / (256 * 2 ** zoom);
  const w = Math.min(SCREEN.width * degPerPx * 2, MAX_BBOX_SPAN_DEG);
  const h = Math.min(SCREEN.height * degPerPx * Math.cos((center[1] * Math.PI) / 180) * 2, MAX_BBOX_SPAN_DEG);
  const r = (x: number) => Number(x.toFixed(4));
  return [r(center[0] - w / 2), r(center[1] - h / 2), r(center[0] + w / 2), r(center[1] + h / 2)];
}

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;

const env = loadEnv();
const pool = createPool(env.databaseUrl);
const prisma = createPrisma(pool);
const auth = createAuth({ prisma, secret: env.betterAuthSecret, baseURL: env.betterAuthUrl });
await warmUp(pool, { info: () => undefined, warn: console.warn });
const data = await seed(pool, prisma, auth);
await prisma.user.upsert({ where: { id: BENCH_USER.id }, create: BENCH_USER, update: {} });

const routeIds = await insertSyntheticRoutes(pool, {
  templateSubmissionIds: data.routes.map((r) => r.submissionId),
  copies: SYNTHETIC_ROUTES,
  bbox: JHB,
  authorId: BENCH_USER.id,
});
await pool.query('ANALYZE submission');
const server = createApp({ pool, prisma, auth }).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

try {
  const samples: { ms: number; zoom: number; bytes: number; routes: number }[] = [];
  for (let i = 0; i < REQUESTS; i++) {
    const zoom = 11 + Math.floor(Math.random() * 5);
    const center: [number, number] = [
      JHB[0] + Math.random() * (JHB[2] - JHB[0]),
      JHB[1] + Math.random() * (JHB[3] - JHB[1]),
    ];
    const started = performance.now();
    const res = await fetch(`${base}/api/routes?bbox=${requestBox(center, zoom).join(',')}`);
    const text = await res.text();
    const ms = performance.now() - started;
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
    samples.push({ ms, zoom, bytes: text.length, routes: RoutesResponseSchema.parse(JSON.parse(text)).features.length });
  }

  const report = (label: string, rows: typeof samples) => {
    const ms = rows.map((s) => s.ms).sort((a, b) => a - b);
    const kb = rows.map((s) => s.bytes / 1024);
    const routes = rows.map((s) => s.routes);
    console.info(
      `${label.padEnd(6)} n=${String(rows.length).padStart(3)}  p50 ${pct(ms, 50).toFixed(0).padStart(4)} ms  p95 ${pct(ms, 95).toFixed(0).padStart(4)} ms  max ${ms.at(-1)!.toFixed(0).padStart(4)} ms  ` +
        `routes avg ${(routes.reduce((a, b) => a + b, 0) / rows.length).toFixed(1)} max ${Math.max(...routes)}  ` +
        `payload avg ${(kb.reduce((a, b) => a + b, 0) / rows.length).toFixed(0)} KB max ${Math.max(...kb).toFixed(0)} KB`,
    );
  };
  console.info(`viewport bench: ${data.routes.length} seeded + ${routeIds.length} synthetic routes, ${REQUESTS} requests`);
  report('all', samples);
  for (let z = 11; z <= 15; z++) report(`z${z}`, samples.filter((s) => s.zoom === z));
  const p95 = pct(samples.map((s) => s.ms).sort((a, b) => a - b), 95);
  console.info(p95 < 500 ? `OK: p95 ${p95.toFixed(0)} ms < 500 ms` : `MISS: p95 ${p95.toFixed(0)} ms ≥ 500 ms`);
} finally {
  server.close();
  await deleteRoutes(pool, routeIds);
  await prisma.user.delete({ where: { id: BENCH_USER.id } });
  await prisma.$disconnect();
  await pool.end();
}
