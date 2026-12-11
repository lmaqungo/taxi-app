// Path computation for drawn routes (spec §7.3). Part of the `geo` module. Ported from the
// M0 spike's dots pipeline (spike/m0/server/src/geo.ts `computeNodeRoute`, `stepCtes`).
//
// Every point snaps onto its nearest routable street at the tap position (not the nearest
// junction), then the snapped points are routed in order with pgr_withPointsVia: directed,
// so one-way streets are respected, each leg searching only the box around its two points
// grown by LEG_MARGIN_M. The road tables (`roads` schema) are read-only here.
import type pg from 'pg';
import {
  DETOUR_MIN_EXTRA_M,
  DETOUR_RATIO,
  LEG_MARGIN_M,
  MAX_ROUTE_M,
  type Leg,
  type LngLat,
} from '@taxi/shared';

type LineString = { type: 'LineString'; coordinates: LngLat[] };

/** How long one routing request may run before the database stops it (a backstop: p95 target is 1 s). */
const STATEMENT_TIMEOUT = '5s';

/** Time spent waiting for a pool connection, and computing once it was acquired (FINDINGS: report them apart). */
export interface Timing {
  queueMs: number;
  computeMs: number;
}

/** Thrown when the caller's signal aborted the work (the client went away). */
export class Aborted extends Error {
  constructor() {
    super('aborted');
  }
}

/**
 * Runs `fn` in a read-only transaction on its own pool connection. If `signal` aborts
 * while the query runs, the query is cancelled in the database too (FINDINGS: the spike let
 * abandoned work run on). Timing starts once the connection is acquired.
 *
 * A cancel names the connection's backend, not a query, and travels on another connection,
 * so it can land after this work has finished. A connection that was sent one is therefore
 * closed, never handed back to the pool, or the late cancel would stop the next request's
 * query on it.
 */
export async function withRouting<T>(
  pool: pg.Pool,
  signal: AbortSignal | undefined,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<{ result: T; timing: Timing }> {
  const queued = performance.now();
  const client = await pool.connect();
  const started = performance.now();
  // Set from the abort listener; a holder, so TypeScript doesn't narrow it to its first value.
  const cancel: { sent: Promise<unknown> | null } = { sent: null };
  const onAbort = (pid: number) => () => {
    cancel.sent = pool.query('SELECT pg_cancel_backend($1)', [pid]).catch(() => undefined);
  };
  let listener: (() => void) | undefined;
  try {
    if (signal?.aborted) throw new Aborted();
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
    const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    listener = onAbort(rows[0]!.pid);
    signal?.addEventListener('abort', listener, { once: true });
    const result = await fn(client);
    await client.query('COMMIT');
    return { result, timing: { queueMs: started - queued, computeMs: performance.now() - started } };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (cancel.sent || signal?.aborted) throw new Aborted();
    throw err;
  } finally {
    if (listener) signal?.removeEventListener('abort', listener);
    if (cancel.sent) await cancel.sent;
    // Passing `true` closes the connection instead of returning it to the pool.
    client.release(cancel.sent !== null);
  }
}

interface Snap {
  edge: number;
  fraction: number;
  at: LngLat;
  street: string | null;
}

/** How many nearest streets (by the GiST index) are measured in metres for each point. */
const SNAP_CANDIDATES = 8;

/**
 * Snaps every point in one query (§7.3.1): the 8 nearest streets by index, then the
 * closest by metric distance; the point lands on that street at the tap position.
 * `street` is the nearest *named* street among the candidates (service lanes often have
 * no name), for the default roadside label (§4).
 */
async function snapPoints(db: pg.PoolClient, points: LngLat[]): Promise<Snap[]> {
  const { rows } = await db.query<{ ord: number; edge: string; fraction: number; x: number; y: number; street: string | null }>(
    `WITH pts AS (
       SELECT u.ord, ST_SetSRID(ST_MakePoint(u.x, u.y), 4326) AS p
       FROM unnest($1::float8[], $2::float8[]) WITH ORDINALITY AS u(x, y, ord)),
     cand AS (
       SELECT pts.ord, k.gid, k.name, k.g,
              ST_LineLocatePoint(k.g, pts.p)::float8 AS fraction,
              ST_Distance(k.g::geography, pts.p::geography) AS dist
       FROM pts CROSS JOIN LATERAL (
         SELECT w.gid, w.name, w.the_geom AS g FROM roads.ways w
         ORDER BY w.the_geom <-> pts.p LIMIT ${SNAP_CANDIDATES}) k)
     SELECT DISTINCT ON (c.ord) c.ord::int, c.gid AS edge, c.fraction,
            round(ST_X(ST_LineInterpolatePoint(c.g, c.fraction))::numeric, 6)::float8 AS x,
            round(ST_Y(ST_LineInterpolatePoint(c.g, c.fraction))::numeric, 6)::float8 AS y,
            (SELECT n.name FROM cand n WHERE n.ord = c.ord AND n.name IS NOT NULL ORDER BY n.dist LIMIT 1) AS street
     FROM cand c
     ORDER BY c.ord, c.dist`,
    [points.map((p) => p[0]), points.map((p) => p[1])],
  );
  if (rows.length !== points.length) throw new Error('no road network to snap to (run `pnpm roads:import`)');
  return rows.map((r) => ({ edge: Number(r.edge), fraction: r.fraction, at: [r.x, r.y], street: r.street }));
}

type Box = { xmin: number; ymin: number; xmax: number; ymax: number };

/** Box as a literal envelope (numbers came from PostGIS, so inlining them is safe). */
const envelope = (b: Box) => `ST_MakeEnvelope(${b.xmin}, ${b.ymin}, ${b.xmax}, ${b.ymax}, 4326)`;

/**
 * pgRouting rows -> one oriented geometry per step. Expects CTEs `raw(path_id, path_seq,
 * node, edge, next_node)` and `pins(pid, fraction)` for the negative point ids. Each step
 * runs along one edge from fraction f0 to f1 (0 = edge source, 1 = target); the first and
 * last steps of a leg cover part of an edge, cut at the snapped points with
 * ST_LineSubstring so the path ends exactly at them, and measured on that part.
 */
const STEP_CTES = `
  s0 AS (
    SELECT r.path_id, r.path_seq, w.length_m, w.the_geom,
           coalesce((SELECT fraction FROM pins WHERE pid = r.node), CASE WHEN r.node = w.source THEN 0 ELSE 1 END)::float8 AS f0,
           coalesce((SELECT fraction FROM pins WHERE pid = r.next_node), CASE WHEN r.next_node = w.target THEN 1 ELSE 0 END)::float8 AS f1
    FROM raw r JOIN roads.ways w ON w.gid = r.edge
    WHERE r.edge > 0
  ),
  s1 AS (
    SELECT path_id, path_seq, g,
           CASE WHEN partial THEN ST_Length(g::geography) ELSE length_m END AS length_m
    FROM (SELECT path_id, path_seq, length_m, NOT (abs(f1 - f0) = 1) AS partial,
                 CASE WHEN f0 <= f1 THEN ST_LineSubstring(the_geom, f0, f1)
                      ELSE ST_Reverse(ST_LineSubstring(the_geom, f1, f0)) END AS g
          FROM s0 WHERE f0 <> f1) x
  )`;

/** Great-circle distance in metres between two snapped points (straight line for the detour test). */
function haversineM(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(h));
}

/** §7.3.3: much longer than the straight line, by a ratio and by a margin. A hint, never a failure. */
export function isDetour(lengthM: number, straightM: number): boolean {
  return lengthM > straightM * DETOUR_RATIO && lengthM - straightM > DETOUR_MIN_EXTRA_M;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The legs between consecutive `points` (at least 2), one per pair, in order. A point that
 * snaps onto the same spot as the previous one gives an empty leg (status ok, length 0, no
 * geometry), so the route runs straight from the previous point to the next (§7.3.1).
 */
export async function routeLegs(db: pg.PoolClient, points: LngLat[]): Promise<Leg[]> {
  const snaps = await snapPoints(db, points);

  // Consecutive points on the same spot share a stop: pgRouting needs distinct points.
  const stopOf: number[] = [];
  const stops: Snap[] = [];
  for (const s of snaps) {
    const prev = stops.at(-1);
    if (!prev || prev.edge !== s.edge || Math.abs(prev.fraction - s.fraction) >= 1e-9) stops.push(s);
    stopOf.push(stops.length - 1);
  }

  const routed = new Map<number, { lengthM: number; geometry: LineString }>();
  if (stops.length >= 2) {
    // Each leg's search region: its envelope grown by the margin (legs are short, so this stays small).
    const from = stops.slice(0, -1);
    const to = stops.slice(1);
    const { rows: boxes } = await db.query<Box>(
      `SELECT ST_XMin(e)::float8 AS xmin, ST_YMin(e)::float8 AS ymin, ST_XMax(e)::float8 AS xmax, ST_YMax(e)::float8 AS ymax
       FROM (SELECT ST_Envelope(ST_Buffer(ST_MakeLine(ST_SetSRID(ST_MakePoint(ax, ay), 4326),
                                                      ST_SetSRID(ST_MakePoint(bx, by), 4326))::geography, $5)::geometry) AS e
             FROM unnest($1::float8[], $2::float8[], $3::float8[], $4::float8[]) WITH ORDINALITY AS u(ax, ay, bx, by, ord)
             ORDER BY ord) s`,
      [from.map((s) => s.at[0]), from.map((s) => s.at[1]), to.map((s) => s.at[0]), to.map((s) => s.at[1]), LEG_MARGIN_M],
    );
    const envs = boxes.map((b) => `(${envelope(b)})`).join(', ');
    // One-way streets: osm2pgrouting marks a forbidden direction with a negative cost.
    const edgesSql = `
      SELECT w.gid AS id, w.source, w.target,
             CASE WHEN w.cost < 0 THEN -1 ELSE w.length_m END AS cost,
             CASE WHEN w.reverse_cost < 0 THEN -1 ELSE w.length_m END AS reverse_cost
      FROM roads.ways w
      WHERE w.gid IN (SELECT w2.gid FROM (VALUES ${envs}) e(g) JOIN roads.ways w2 ON w2.the_geom && e.g)`;
    // Edge ids and fractions came from PostGIS, so they are safe to inline.
    const pointsSql = stops
      .map((s, i) => `SELECT ${i + 1} AS pid, ${s.edge}::bigint AS edge_id, ${s.fraction}::float8 AS fraction`)
      .join(' UNION ALL ');
    const pids = stops.map((_, i) => -(i + 1));

    // One routing call through every stop; strict => false skips (and so reveals) impossible legs.
    const { rows } = await db.query<{ start_pid: string; length_m: number; geometry: LineString }>(
      `WITH pins(pid, fraction) AS (SELECT * FROM unnest($2::bigint[], $3::float8[])),
       raw AS (SELECT d.start_vid AS path_id, d.path_seq, d.node, d.edge,
                      lead(d.node) OVER (PARTITION BY d.path_id ORDER BY d.path_seq) AS next_node
               FROM pgr_withPointsVia($1, $4, $5::bigint[], 'b', directed => true, strict => false, details => false) d),
       ${STEP_CTES}
       SELECT path_id::bigint AS start_pid, sum(length_m)::float8 AS length_m,
              ST_AsGeoJSON(ST_MakeLine(g ORDER BY path_seq), 6)::json AS geometry
       FROM s1 GROUP BY path_id`,
      [edgesSql, pids, stops.map((s) => s.fraction), pointsSql, pids],
    );
    for (const r of rows) routed.set(-Number(r.start_pid) - 1, { lengthM: r.length_m, geometry: r.geometry });
  }

  return snaps.slice(1).map((to, i): Leg => {
    const from = snaps[i]!;
    const base = { from: from.at, to: to.at, fromStreet: from.street, toStreet: to.street };
    const stop = stopOf[i]!;
    if (stopOf[i + 1] === stop) return { ...base, status: 'ok', lengthM: 0, straightM: 0, geometry: null };
    const straightM = round1(haversineM(stops[stop]!.at, stops[stop + 1]!.at));
    const r = routed.get(stop);
    if (!r) return { ...base, status: 'no_path', lengthM: 0, straightM, geometry: null };
    // The path starts and ends exactly at the snapped points (rule 9).
    const coords = r.geometry.coordinates;
    coords[0] = from.at;
    coords[coords.length - 1] = to.at;
    const lengthM = round1(r.lengthM);
    return { ...base, status: isDetour(lengthM, straightM) ? 'detour' : 'ok', lengthM, straightM, geometry: r.geometry };
  });
}

export type RouteResult =
  | { status: 'ok'; legs: Leg[]; lengthM: number; geometry: LineString }
  | { status: 'no_path'; legs: Leg[] }
  | { status: 'too_long'; legs: Leg[]; lengthM: number }
  /** Every point snapped onto one spot: there is no path to save. */
  | { status: 'empty'; legs: Leg[] };

/**
 * The whole route through `points` (§7.3.4–6): valid only if every leg has a path and the
 * total is at most MAX_ROUTE_M. The full path is the legs joined in order.
 */
export async function routeThrough(db: pg.PoolClient, points: LngLat[]): Promise<RouteResult> {
  const legs = await routeLegs(db, points);
  if (legs.some((l) => l.status === 'no_path')) return { status: 'no_path', legs };
  const lengthM = round1(legs.reduce((sum, l) => sum + l.lengthM, 0));
  if (lengthM > MAX_ROUTE_M) return { status: 'too_long', legs, lengthM };
  const coordinates = legs.flatMap((l) => l.geometry?.coordinates ?? []).filter((c, i, all) => {
    const prev = all[i - 1];
    return !prev || prev[0] !== c[0] || prev[1] !== c[1];
  });
  if (coordinates.length < 2) return { status: 'empty', legs };
  return { status: 'ok', legs, lengthM, geometry: { type: 'LineString', coordinates } };
}
