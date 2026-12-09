/**
 * M0 spike: ALL spatial SQL lives here (CLAUDE.md geo rule).
 * SRID 4326, coordinates [lng, lat], lengths in metres via geography.
 * Road tables (ways, ways_vertices_pgr) come from osm2pgrouting and are read-only.
 */
import pg from 'pg';
import type { LngLat, NodeParams, PaintedArea, PathParams } from './schemas.ts';

export type LineStringGeom = { type: 'LineString'; coordinates: LngLat[] };

export type CoveredSegment = { gid: number; name: string | null; coverage: number; geometry: LineStringGeom };

export type GapSection = { lengthM: number; geometry: LineStringGeom };

export type PathResult =
  | { status: 'empty'; timingMs: number }
  | { status: 'no_path'; timingMs: number; paintedEdges: number }
  | {
      status: 'ok' | 'gap' | 'too_long';
      timingMs: number;
      paintedEdges: number;
      lengthM: number;
      unpaintedM: number;
      unpaintedShare: number;
      geometry: LineStringGeom;
      gaps: GapSection[];
      /** ms per phase: painted, bbox, snap, [corridor], route */
      phases: Record<string, number>;
    };

export const MAX_PATH_M = 150_000; // spec §7.3.6

export const POOL_SIZE = 4;

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: POOL_SIZE, idleTimeoutMillis: 0 });
}

/**
 * Server start-up warm-up (M0 finding: the first request after a DB restart hit the
 * 15 s statement timeout). Loads the road tables + indexes into shared_buffers and
 * opens every pool connection with PostGIS/PROJ already loaded (~0.6 s per backend).
 */
export async function warmUp(pool: pg.Pool): Promise<void> {
  await pool.query('CREATE EXTENSION IF NOT EXISTS pg_prewarm');
  await pool.query(
    `SELECT sum(pg_prewarm(c.oid))::bigint AS blocks
     FROM pg_class c
     WHERE c.relname IN ('ways', 'ways_vertices_pgr')
        OR c.oid IN (SELECT indexrelid FROM pg_index WHERE indrelid IN ('ways'::regclass, 'ways_vertices_pgr'::regclass))`,
  );
  const clients = await Promise.all(Array.from({ length: POOL_SIZE }, () => pool.connect()));
  try {
    await Promise.all(clients.map((c) => c.query(`SELECT ST_Buffer('SRID=4326;POINT(28 -26)'::geography, 1)`)));
  } finally {
    clients.forEach((c) => c.release());
  }
}

/**
 * Loads the painted area into session temp tables:
 *   m0_area(g)      the whole painted (Multi)Polygon, made valid
 *   m0_parts(g)     the area subdivided into small pieces (fast intersections)
 *   m0_painted(gid) road edges with >= coverage of their length inside the area
 * Must run inside a transaction; tables drop on commit.
 */
async function loadPainted(client: pg.PoolClient, area: PaintedArea, coverage: number): Promise<number> {
  await client.query(
    `CREATE TEMP TABLE m0_area ON COMMIT DROP AS
       SELECT ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)), 3) AS g`,
    [JSON.stringify(area)],
  );
  // Small pieces keep both the index lookups and the intersections cheap.
  // A low-vertex outline (e.g. one straight stroke) is densified first, else
  // ST_Subdivide leaves it whole and its bbox pulls in every nearby road.
  // Real smoothed strokes already have plenty of vertices, so skip the cost.
  await client.query(
    `CREATE TEMP TABLE m0_parts ON COMMIT DROP AS
       SELECT ST_Subdivide(CASE WHEN ST_NPoints(g) < 400 THEN ST_Segmentize(g::geography, 50)::geometry ELSE g END, 24) AS g
       FROM m0_area`,
  );
  const res = await client.query(
    `CREATE TEMP TABLE m0_painted ON COMMIT DROP AS
       SELECT x.gid, LEAST(1.0, sum(x.inside_m) / NULLIF(max(x.length_m), 0)) AS coverage
       FROM m0_parts p
       CROSS JOIN LATERAL (
         SELECT w.gid, w.length_m, ST_Length(ST_Intersection(w.the_geom, p.g)::geography) AS inside_m
         FROM ways w
         WHERE w.the_geom && p.g AND ST_Intersects(w.the_geom, p.g)
       ) x
       GROUP BY x.gid
       HAVING sum(x.inside_m) / NULLIF(max(x.length_m), 0) >= $1`,
    [coverage],
  );
  await client.query('CREATE UNIQUE INDEX ON m0_painted (gid)');
  await client.query('ANALYZE m0_painted');
  return res.rowCount ?? 0;
}

async function inTransaction<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL statement_timeout = '15s'`);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** §7.1.5 feedback highlight: road segments the painting covers (unordered). */
export async function coveredSegments(pool: pg.Pool, area: PaintedArea, coverage: number): Promise<CoveredSegment[]> {
  return inTransaction(pool, async (c) => {
    await loadPainted(c, area, coverage);
    const { rows } = await c.query(
      `SELECT w.gid, w.name, p.coverage::float8 AS coverage, ST_AsGeoJSON(w.the_geom, 6)::json AS geometry
       FROM m0_painted p JOIN ways w USING (gid)`,
    );
    return rows as CoveredSegment[];
  });
}

type Box = { xmin: number; ymin: number; xmax: number; ymax: number };

/** Box as a literal envelope (numbers came from PostGIS, so inlining is safe). */
const envelope = (b: Box) => `ST_MakeEnvelope(${b.xmin}, ${b.ymin}, ${b.xmax}, ${b.ymax}, 4326)`;

/** Nearest road vertex to a point, restricted to the search box. */
async function nearestVertex(c: pg.PoolClient, p: LngLat, box: Box): Promise<number | null> {
  const { rows } = await c.query(
    `SELECT v.id FROM ways_vertices_pgr v
     WHERE v.the_geom && ST_MakeEnvelope($3, $4, $5, $6, 4326)
     ORDER BY v.the_geom <-> ST_SetSRID(ST_MakePoint($1, $2), 4326)
     LIMIT 1`,
    [p[0], p[1], box.xmin, box.ymin, box.xmax, box.ymax],
  );
  return rows.length ? Number(rows[0].id) : null;
}

/** Pins snap to a painted street within this distance before falling back to the nearest street. */
export const SNAP_PAINTED_M = 75;

type EdgePoint = { edge: number; fraction: number };

/**
 * Pin -> a point on a road edge, for pgr_withPoints (M0 experiment, `snap: 'edge'`).
 * Prefers the nearest painted edge within SNAP_PAINTED_M, so a pin dropped beside the
 * painted road doesn't snap to an unpainted service lane. KNN (<->) only picks candidates;
 * the final choice uses metric (geography) distance.
 */
async function snapToEdge(c: pg.PoolClient, p: LngLat, box: Box, paintedOnly: boolean): Promise<EdgePoint | null> {
  const pt = 'ST_SetSRID(ST_MakePoint($1, $2), 4326)';
  const pick = async (from: string, where: string, extra: unknown[] = []) => {
    const { rows } = await c.query(
      `SELECT gid, ST_LineLocatePoint(g, ${pt})::float8 AS fraction, ST_Distance(g::geography, ${pt}::geography)::float8 AS dist
       FROM (SELECT w.gid, w.the_geom AS g FROM ${from} ${where} ORDER BY w.the_geom <-> ${pt} LIMIT 8) k
       ORDER BY dist LIMIT 1`,
      [p[0], p[1], ...extra],
    );
    return rows[0] as { gid: string; fraction: number; dist: number } | undefined;
  };
  const painted = await pick('m0_painted p JOIN ways w USING (gid)', '');
  if (painted && (paintedOnly || painted.dist <= SNAP_PAINTED_M)) return { edge: Number(painted.gid), fraction: painted.fraction };
  if (paintedOnly) return null;
  const any = await pick('ways w', 'WHERE w.the_geom && ST_MakeEnvelope($3, $4, $5, $6, 4326)', [box.xmin, box.ymin, box.xmax, box.ymax]);
  return any ? { edge: Number(any.gid), fraction: any.fraction } : null;
}

/**
 * Shared CTEs: route rows -> one oriented geometry per step.
 * Expects CTEs `raw(path_id, path_seq, node, edge, next_node)` (pgRouting output, with
 * next_node = the following row's node in the same path) and `pins(pid, fraction)` for
 * the negative point ids of pgr_withPoints*. Each step runs along one edge from fraction
 * f0 to f1 (0 = edge source, 1 = target); steps that start or end at a point cover part
 * of an edge, and their length is measured on that part. Produces
 * `s1(path_id, path_seq, length_m, painted_edge, partial, g)`.
 */
function stepCtes(withPainted: boolean): string {
  return `s0 AS (
         SELECT r.path_id, r.path_seq, w.length_m, w.the_geom, ${withPainted ? '(p.gid IS NOT NULL)' : 'false'} AS painted_edge,
                coalesce((SELECT fraction FROM pins WHERE pid = r.node), CASE WHEN r.node = w.source THEN 0 ELSE 1 END)::float8 AS f0,
                coalesce((SELECT fraction FROM pins WHERE pid = r.next_node), CASE WHEN r.next_node = w.target THEN 1 ELSE 0 END)::float8 AS f1
         FROM raw r JOIN ways w ON w.gid = r.edge ${withPainted ? 'LEFT JOIN m0_painted p ON p.gid = w.gid' : ''}
         WHERE r.edge > 0
       ),
       s1 AS (
         SELECT path_id, path_seq, painted_edge, partial, g,
                CASE WHEN partial THEN ST_Length(g::geography) ELSE length_m END AS length_m
         FROM (SELECT path_id, path_seq, length_m, painted_edge, NOT (abs(f1 - f0) = 1) AS partial,
                      CASE WHEN f0 <= f1 THEN ST_LineSubstring(the_geom, f0, f1) ELSE ST_Reverse(ST_LineSubstring(the_geom, f1, f0)) END AS g
               FROM s0 WHERE f0 <> f1) x
       )`;
}

/** §7.3: covered segments -> cost-weighted shortest path -> acceptance test. */
export async function computePath(
  pool: pg.Pool,
  area: PaintedArea,
  origin: LngLat,
  destination: LngLat,
  params: PathParams,
): Promise<PathResult> {
  const t0 = performance.now();
  const phases: Record<string, number> = {};
  let tp = t0;
  const mark = (name: string) => {
    const now = performance.now();
    phases[name] = now - tp;
    tp = now;
  };
  return inTransaction(pool, async (c) => {
    const paintedEdges = await loadPainted(c, area, params.coverage);
    mark('painted');
    if (paintedEdges === 0) return { status: 'empty', timingMs: performance.now() - t0 };

    // Search box: bbox of painting + both pins, grown by marginM metres.
    const { rows: boxRows } = await c.query(
      `SELECT ST_XMin(e)::float8 AS xmin, ST_YMin(e)::float8 AS ymin, ST_XMax(e)::float8 AS xmax, ST_YMax(e)::float8 AS ymax
       FROM (SELECT ST_Envelope(ST_Buffer(ST_Envelope(ST_Collect(ARRAY[
                a.g, ST_SetSRID(ST_MakePoint($1, $2), 4326), ST_SetSRID(ST_MakePoint($3, $4), 4326)
              ]))::geography, $5)::geometry) AS e
             FROM m0_area a) s`,
      [origin[0], origin[1], destination[0], destination[1], params.marginM],
    );
    const box = boxRows[0] as Box;
    mark('bbox');

    // Where the path starts and ends (§7.3.2).
    // 'vertex': spec as written, the road vertex (junction) nearest each pin.
    // 'edge' (M0 experiment): the point on the nearest street, so the path starts/ends at the pins.
    let from: number, to: number;
    let pinA: EdgePoint | null = null;
    let pinB: EdgePoint | null = null;
    if (params.snap === 'edge') {
      pinA = await snapToEdge(c, origin, box, params.mode === 'hard');
      pinB = await snapToEdge(c, destination, box, params.mode === 'hard');
      if (!pinA || !pinB || (pinA.edge === pinB.edge && pinA.fraction === pinB.fraction)) {
        return { status: 'no_path', timingMs: performance.now() - t0, paintedEdges };
      }
      [from, to] = [-1, -2]; // pgr_withPoints: negative ids are points
    } else {
      const a = await nearestVertex(c, origin, box);
      const b = await nearestVertex(c, destination, box);
      if (a === null || b === null || a === b) return { status: 'no_path', timingMs: performance.now() - t0, paintedEdges };
      [from, to] = [a, b];
    }
    mark('snap');

    // Search region (§7.3.2). 'bbox': spec as written, painting + pins bbox grown by marginM.
    // 'corridor' (M0 experiment): only edges near the painting or the pins, i.e. the bboxes of
    // the painted pieces and pins each grown by marginM. Far fewer edges on long diagonal routes.
    let region = `WHERE w.the_geom && ${envelope(box)}`;
    if (params.search === 'corridor') {
      await c.query(
        `CREATE TEMP TABLE m0_search ON COMMIT DROP AS
           SELECT DISTINCT w.gid
           FROM (SELECT ST_Envelope(ST_Buffer(ST_Envelope(g)::geography, $1)::geometry) AS e FROM m0_parts
                 UNION ALL SELECT ST_Envelope(ST_Buffer(ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $1)::geometry)
                 UNION ALL SELECT ST_Envelope(ST_Buffer(ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $1)::geometry)) r
           JOIN ways w ON w.the_geom && r.e`,
        [params.marginM, origin[0], origin[1], destination[0], destination[1]],
      );
      await c.query('CREATE UNIQUE INDEX ON m0_search (gid)');
      await c.query('ANALYZE m0_search');
      region = 'JOIN m0_search s ON s.gid = w.gid';
      mark('corridor');
    }

    // Edge costs. Soft: unpainted edges cost `penalty` x length. Hard: unpainted edges are absent.
    // One-way streets: osm2pgrouting marks a forbidden direction with a negative cost.
    // `penalty` is a zod-validated number, so interpolating it into the edges SQL is safe.
    const factor = `CASE WHEN p.gid IS NULL THEN ${Number(params.penalty)} ELSE 1 END`;
    const join = params.mode === 'hard' ? 'JOIN m0_painted p USING (gid)' : 'LEFT JOIN m0_painted p USING (gid)';
    const edgesSql = `
      SELECT w.gid AS id, w.source, w.target,
             CASE WHEN w.cost < 0 THEN -1 ELSE w.length_m * ${factor} END AS cost,
             CASE WHEN w.reverse_cost < 0 THEN -1 ELSE w.length_m * ${factor} END AS reverse_cost
      FROM ways w ${join}
      ${region}`;

    // Edge ids and fractions came from PostGIS, so they are safe to inline.
    const pointsSql = pinA && pinB
      ? `SELECT 1 AS pid, ${pinA.edge}::bigint AS edge_id, ${pinA.fraction}::float8 AS fraction
         UNION ALL SELECT 2, ${pinB.edge}::bigint, ${pinB.fraction}::float8`
      : null;
    const routeFn = pointsSql
      ? `pgr_withPoints($1, $7, $2::bigint, $3::bigint, 'b', directed => true, details => false)`
      : 'pgr_dijkstra($1, $2::bigint, $3::bigint, directed => true)';

    // Each step runs along one edge from fraction f0 to f1 (0 = edge source, 1 = target).
    // Steps that start or end at a pin cover part of an edge: their length and their
    // painted share are measured on that part only.
    const { rows } = await c.query(
      `WITH pins(pid, fraction) AS (VALUES (-1::bigint, $4::float8), (-2::bigint, $5::float8)),
       raw AS (SELECT 1 AS path_id, d.path_seq, d.node, d.edge, lead(d.node) OVER (ORDER BY d.path_seq) AS next_node FROM ${routeFn} d),
       ${stepCtes(true)},
       steps AS (
         SELECT path_seq, g, length_m,
                CASE WHEN partial
                     THEN coalesce((SELECT sum(ST_Length(ST_Intersection(s.g, p.g)::geography)) FROM m0_parts p WHERE p.g && s.g), 0)
                          / NULLIF(length_m, 0) >= $6::float8
                     ELSE painted_edge END AS painted
         FROM s1 s
       ),
       runs AS (
         SELECT *, path_seq - row_number() OVER (PARTITION BY painted ORDER BY path_seq) AS run
         FROM steps
       ),
       gaps AS (
         SELECT json_agg(json_build_object('lengthM', len, 'geometry', ST_AsGeoJSON(g, 6)::json) ORDER BY first_seq) AS gaps
         FROM (SELECT min(path_seq) AS first_seq, sum(length_m) AS len, ST_MakeLine(g ORDER BY path_seq) AS g
               FROM runs WHERE NOT painted GROUP BY run) x
       )
       SELECT count(*)::int AS n,
              coalesce(sum(length_m), 0)::float8 AS length_m,
              coalesce(sum(length_m) FILTER (WHERE NOT painted), 0)::float8 AS unpainted_m,
              ST_AsGeoJSON(ST_MakeLine(g ORDER BY path_seq), 6)::json AS geometry,
              (SELECT gaps FROM gaps) AS gaps
       FROM steps`,
      [
        edgesSql, from, to,
        pinA?.fraction ?? null, pinB?.fraction ?? null,
        params.coverage,
        ...(pointsSql ? [pointsSql] : []),
      ],
    );

    mark('route');
    const r = rows[0];
    if (!r || r.n === 0) return { status: 'no_path', timingMs: performance.now() - t0, paintedEdges };

    const lengthM: number = r.length_m;
    const unpaintedM: number = r.unpainted_m;
    const unpaintedShare = lengthM > 0 ? unpaintedM / lengthM : 1;
    const status = lengthM > MAX_PATH_M ? 'too_long' : unpaintedShare <= params.gapTolerance ? 'ok' : 'gap';
    return {
      status,
      timingMs: performance.now() - t0,
      paintedEdges,
      lengthM,
      unpaintedM,
      unpaintedShare,
      geometry: r.geometry as LineStringGeom,
      gaps: (r.gaps ?? []) as GapSection[],
      phases,
    };
  });
}

/**
 * Plain shortest path by length between the vertices nearest two points
 * (no painting). Test/bench helper for building synthetic paintings.
 */
export async function plainShortestPath(pool: pg.Pool, a: LngLat, b: LngLat): Promise<LineStringGeom | null> {
  const { rows } = await pool.query(
    `WITH s AS (SELECT id FROM ways_vertices_pgr ORDER BY the_geom <-> ST_SetSRID(ST_MakePoint($1, $2), 4326) LIMIT 1),
          t AS (SELECT id FROM ways_vertices_pgr ORDER BY the_geom <-> ST_SetSRID(ST_MakePoint($3, $4), 4326) LIMIT 1),
          route AS (
            SELECT d.path_seq, d.node, d.edge FROM pgr_dijkstra(
              'SELECT gid AS id, source, target,
                      CASE WHEN cost < 0 THEN -1 ELSE length_m END AS cost,
                      CASE WHEN reverse_cost < 0 THEN -1 ELSE length_m END AS reverse_cost
               FROM ways',
              (SELECT id FROM s), (SELECT id FROM t), directed => true) d
            WHERE d.edge <> -1)
     SELECT ST_AsGeoJSON(ST_MakeLine(CASE WHEN w.source = r.node THEN w.the_geom ELSE ST_Reverse(w.the_geom) END
                                     ORDER BY r.path_seq), 6)::json AS geometry
     FROM route r JOIN ways w ON w.gid = r.edge`,
    [a[0], a[1], b[0], b[1]],
  );
  return (rows[0]?.geometry as LineStringGeom | null) ?? null;
}

/**
 * Length-weighted agreement between a computed path and a reference path:
 * share of each line's length lying within `toleranceM` of the other.
 */
export async function matchScore(
  pool: pg.Pool,
  result: LineStringGeom,
  reference: LineStringGeom,
  toleranceM = 10,
): Promise<{ resultInRef: number; refInResult: number }> {
  const { rows } = await pool.query(
    `WITH a AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g),
          b AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) AS g)
     SELECT ST_Length(ST_Intersection(a.g, ST_Buffer(b.g::geography, $3)::geometry)::geography)
              / NULLIF(ST_Length(a.g::geography), 0) AS result_in_ref,
            ST_Length(ST_Intersection(b.g, ST_Buffer(a.g::geography, $3)::geometry)::geography)
              / NULLIF(ST_Length(b.g::geography), 0) AS ref_in_result
     FROM a, b`,
    [JSON.stringify(result), JSON.stringify(reference), toleranceM],
  );
  return { resultInRef: Number(rows[0].result_in_ref ?? 0), refInResult: Number(rows[0].ref_in_result ?? 0) };
}

// ---- Dots mode (M0 experiment): route through tapped points, leg by leg -------------------

export type NodeLeg = {
  /** Indices into the request's points (0 = origin). */
  from: number;
  to: number;
  status: 'ok' | 'detour' | 'no_path';
  lengthM: number;
  /** Straight-line distance between the two snapped dots. */
  straightM: number;
  geometry: LineStringGeom | null;
};

export type NodeRouteResult = {
  status: 'empty' | 'ok' | 'no_path' | 'too_long';
  timingMs: number;
  /** Each input point moved onto its street. */
  snapped: LngLat[];
  legs: NodeLeg[];
  lengthM: number;
  geometry: LineStringGeom | null;
  phases: Record<string, number>;
};

/** A leg is a detour only if it is also this much longer than the straight line (short legs bend a lot). */
export const DETOUR_MIN_EXTRA_M = 100;

const haversineM = (a: LngLat, b: LngLat): number => {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(h));
};

/**
 * Dots mode: snap every point (origin, dots..., [destination]) to its nearest street, then
 * route through them in order with pgr_withPointsVia (one-way streets respected). Each leg
 * is reported separately: 'detour' when it is much longer than the straight line between its
 * dots (the router probably guessed wrong: add a dot), 'no_path' when there is no legal way.
 */
export async function computeNodeRoute(pool: pg.Pool, points: LngLat[], params: NodeParams): Promise<NodeRouteResult> {
  const t0 = performance.now();
  const phases: Record<string, number> = {};
  let tp = t0;
  const mark = (name: string) => {
    const now = performance.now();
    phases[name] = now - tp;
    tp = now;
  };
  const empty = (snapped: LngLat[]): NodeRouteResult => ({
    status: 'empty', timingMs: performance.now() - t0, snapped, legs: [], lengthM: 0, geometry: null, phases,
  });
  if (points.length < 2) return empty(points);

  return inTransaction(pool, async (c) => {
    // 1. Snap all points in one query: KNN picks candidates, metric distance picks the street.
    const { rows: snaps } = await c.query(
      `WITH pts AS (
         SELECT u.ord, ST_SetSRID(ST_MakePoint(u.x, u.y), 4326) AS p
         FROM unnest($1::float8[], $2::float8[]) WITH ORDINALITY AS u(x, y, ord))
       SELECT pts.ord::int, s.gid::bigint AS edge, s.fraction, ST_X(s.sp)::float8 AS x, ST_Y(s.sp)::float8 AS y
       FROM pts CROSS JOIN LATERAL (
         SELECT c.gid, c.fraction, ST_LineInterpolatePoint(c.g, c.fraction) AS sp
         FROM (SELECT k.gid, k.g, ST_LineLocatePoint(k.g, pts.p)::float8 AS fraction,
                      ST_Distance(k.g::geography, pts.p::geography) AS dist
               FROM (SELECT w.gid, w.the_geom AS g FROM ways w ORDER BY w.the_geom <-> pts.p LIMIT 8) k) c
         ORDER BY c.dist LIMIT 1) s
       ORDER BY pts.ord`,
      [points.map((p) => p[0]), points.map((p) => p[1])],
    );
    const snapped = snaps.map((r) => [r.x, r.y] as LngLat);
    mark('snap');

    // Drop a dot that snapped onto the same spot as the previous one (pgRouting needs distinct points).
    type Stop = { index: number; edge: number; fraction: number };
    const stops: Stop[] = [];
    for (const r of snaps) {
      const prev = stops.at(-1);
      const stop = { index: r.ord - 1, edge: Number(r.edge), fraction: r.fraction as number };
      if (prev && prev.edge === stop.edge && Math.abs(prev.fraction - stop.fraction) < 1e-9) continue;
      stops.push(stop);
    }
    if (stops.length < 2) return empty(snapped);

    // 2. Search region: each leg's envelope grown by marginM (legs are short, so this stays small).
    const { rows: boxes } = await c.query(
      `SELECT ST_XMin(e)::float8 AS xmin, ST_YMin(e)::float8 AS ymin, ST_XMax(e)::float8 AS xmax, ST_YMax(e)::float8 AS ymax
       FROM (SELECT ST_Envelope(ST_Buffer(ST_MakeLine(ST_SetSRID(ST_MakePoint(ax, ay), 4326), ST_SetSRID(ST_MakePoint(bx, by), 4326))::geography, $5)::geometry) AS e
             FROM unnest($1::float8[], $2::float8[], $3::float8[], $4::float8[]) AS u(ax, ay, bx, by)) s`,
      [
        stops.slice(0, -1).map((s) => snapped[s.index][0]), stops.slice(0, -1).map((s) => snapped[s.index][1]),
        stops.slice(1).map((s) => snapped[s.index][0]), stops.slice(1).map((s) => snapped[s.index][1]),
        params.marginM,
      ],
    );
    // Numbers came from PostGIS / the snap query, so inlining them is safe.
    const envs = (boxes as Box[]).map((b) => `(${envelope(b)})`).join(', ');
    const edgesSql = `
      SELECT w.gid AS id, w.source, w.target,
             CASE WHEN w.cost < 0 THEN -1 ELSE w.length_m END AS cost,
             CASE WHEN w.reverse_cost < 0 THEN -1 ELSE w.length_m END AS reverse_cost
      FROM ways w
      WHERE w.gid IN (SELECT w2.gid FROM (VALUES ${envs}) e(g) JOIN ways w2 ON w2.the_geom && e.g)`;
    const pointsSql = stops
      .map((s, i) => `SELECT ${i + 1} AS pid, ${s.edge}::bigint AS edge_id, ${s.fraction}::float8 AS fraction`)
      .join(' UNION ALL ');
    mark('region');

    // 3. One routing call through every stop; strict => false skips (and so reveals) impossible legs.
    const { rows } = await c.query(
      `WITH pins(pid, fraction) AS (SELECT * FROM unnest($2::bigint[], $3::float8[])),
       raw AS (SELECT d.start_vid AS path_id, d.path_seq, d.node, d.edge,
                      lead(d.node) OVER (PARTITION BY d.path_id ORDER BY d.path_seq) AS next_node
               FROM pgr_withPointsVia($1, $4, $5::bigint[], 'b', directed => true, strict => false, details => false) d),
       ${stepCtes(false)}
       SELECT path_id::bigint AS start_pid, sum(length_m)::float8 AS length_m,
              ST_AsGeoJSON(ST_MakeLine(g ORDER BY path_seq), 6)::json AS geometry
       FROM s1 GROUP BY path_id`,
      [
        edgesSql,
        stops.map((_, i) => -(i + 1)),
        stops.map((s) => s.fraction),
        pointsSql,
        stops.map((_, i) => -(i + 1)),
      ],
    );
    mark('route');

    const found = new Map(rows.map((r) => [-Number(r.start_pid), r]));
    const legs: NodeLeg[] = stops.slice(1).map((to, i) => {
      const from = stops[i];
      const straightM = haversineM(snapped[from.index], snapped[to.index]);
      const r = found.get(i + 1);
      if (!r) return { from: from.index, to: to.index, status: 'no_path', lengthM: 0, straightM, geometry: null };
      const lengthM = r.length_m as number;
      const detour = lengthM > straightM * params.detourRatio && lengthM - straightM > DETOUR_MIN_EXTRA_M;
      return { from: from.index, to: to.index, status: detour ? 'detour' : 'ok', lengthM, straightM, geometry: r.geometry as LineStringGeom };
    });

    const lengthM = legs.reduce((sum, l) => sum + l.lengthM, 0);
    const allFound = legs.every((l) => l.status !== 'no_path');
    const coords = legs.flatMap((l, i) => (l.geometry ? (i === 0 ? l.geometry.coordinates : l.geometry.coordinates.slice(1)) : []));
    return {
      status: !allFound ? 'no_path' : lengthM > MAX_PATH_M ? 'too_long' : 'ok',
      timingMs: performance.now() - t0,
      snapped,
      legs,
      lengthM,
      geometry: allFound && coords.length > 1 ? { type: 'LineString', coordinates: coords } : null,
      phases,
    };
  });
}
