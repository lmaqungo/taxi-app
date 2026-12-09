/** Latency profile on synthetic paintings of real JHB shortest paths. pnpm -C server exec tsx bench/profile.ts */
import { buffer } from '@turf/buffer';
import { lineString } from '@turf/helpers';
import { length } from '@turf/length';
import { computePath, createPool, plainShortestPath, warmUp } from '../src/geo.ts';
import { databaseUrl } from '../src/env.ts';
import { PathParamsSchema, type LngLat, type PaintedArea } from '../src/schemas.ts';

const pool = createPool(databaseUrl());
await warmUp(pool);
const P = PathParamsSchema.parse({ ...JSON.parse(process.env.PARAMS ?? '{}') });
const CASES: [string, LngLat, LngLat][] = [
  ['CBD -> Hillbrow', [28.0352, -26.201], [28.049, -26.189]],
  ['Baragwanath -> CBD', [27.94, -26.261], [28.04, -26.204]],
  ['Jabulani -> Sandton', [27.858, -26.243], [28.056, -26.107]],
];
for (const [name, a, b] of CASES) {
  const ref = (await plainShortestPath(pool, a, b))!;
  const km = length(lineString(ref.coordinates));
  const area = buffer(lineString(ref.coordinates), 21, { units: 'meters', steps: 8 })!.geometry as PaintedArea;
  const times: number[] = [];
  const phases: Record<string, number[]> = {};
  let status = '';
  for (let i = 0; i < 10; i++) {
    const r = await computePath(pool, area, a, b, P);
    status = r.status;
    times.push(r.timingMs);
    if ('phases' in r) for (const [k, v] of Object.entries(r.phases)) (phases[k] ??= []).push(v);
  }
  const med = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)];
  times.sort((x, y) => x - y);
  const ph = Object.entries(phases).map(([k, v]) => `${k} ${med(v).toFixed(0)}`).join(', ');
  console.log(`${name.padEnd(22)} ${km.toFixed(1).padStart(5)} km  ${status}  p50 ${times[4].toFixed(0)}  max ${times[9].toFixed(0)} ms  [median ${ph}]`);
}
await pool.end();
