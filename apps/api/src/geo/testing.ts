// Test and bench helpers: fixture inserts and measurements. They live in the `geo` module
// so that tests never write spatial SQL anywhere else. Not for application code: the real
// writes are `geo/ranks.ts` and `geo/submissions.ts`.
import type { LngLat } from '@taxi/shared';
import type { Queryable } from './index.ts';

const POINT = (lng: string, lat: string) => `ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)`;

export async function insertTestRank(
  db: Queryable,
  rank: { name: string; location: LngLat; createdById: string; deletedAt?: Date | null },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO rank (id, name, location, created_by_id, deleted_at)
     VALUES (gen_random_uuid(), $1, ${POINT('$2', '$3')}, $4, $5)
     RETURNING id`,
    [rank.name, rank.location[0], rank.location[1], rank.createdById, rank.deletedAt ?? null],
  );
  return rows[0]!.id;
}

export async function insertTestRoute(db: Queryable): Promise<string> {
  const { rows } = await db.query<{ id: string }>('INSERT INTO route (id) VALUES (gen_random_uuid()) RETURNING id');
  return rows[0]!.id;
}

export interface TestSubmission {
  routeId: string;
  authorId: string;
  state?: 'current' | 'pending' | 'history';
  origin?: LngLat;
  destination?: LngLat;
  originRankId?: string | null;
  destinationRankId?: string | null;
  originLabel?: string | null;
  destinationLabel?: string | null;
  originStreet?: string | null;
  destinationStreet?: string | null;
  nickname?: string | null;
  operatingStart?: string | null;
  operatingEnd?: string | null;
  operatingNote?: string | null;
  fareCents?: number | null;
  fareReportedAt?: Date | null;
  replacedAt?: Date | null;
  deletedAt?: Date | null;
  createdAt?: Date;
}

/** A straight two-point path from origin to destination, with no dots. */
export async function insertTestSubmission(db: Queryable, s: TestSubmission): Promise<string> {
  const origin = s.origin ?? [28.0473, -26.2041];
  const destination = s.destination ?? [28.0567, -26.1929];
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO submission (id, route_id, author_id, state, origin, destination, geometry, dots,
                             origin_rank_id, destination_rank_id, fare_cents, fare_reported_at, replaced_at, deleted_at,
                             origin_label, destination_label, origin_street, destination_street,
                             nickname, operating_start, operating_end, operating_note, created_at)
     VALUES (gen_random_uuid(), $1, $2, $3::submission_state, ${POINT('$4', '$5')}, ${POINT('$6', '$7')},
             ST_MakeLine(${POINT('$4', '$5')}, ${POINT('$6', '$7')}),
             ST_SetSRID('MULTIPOINT EMPTY'::geometry, 4326),
             $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::time, $20::time, $21,
             coalesce($22::timestamptz, now()))
     RETURNING id`,
    [
      s.routeId,
      s.authorId,
      s.state ?? 'current',
      origin[0],
      origin[1],
      destination[0],
      destination[1],
      s.originRankId ?? null,
      s.destinationRankId ?? null,
      s.fareCents ?? null,
      s.fareReportedAt ?? null,
      s.replacedAt ?? null,
      s.deletedAt ?? null,
      s.originLabel ?? null,
      s.destinationLabel ?? null,
      s.originStreet ?? null,
      s.destinationStreet ?? null,
      s.nickname ?? null,
      s.operatingStart ?? null,
      s.operatingEnd ?? null,
      s.operatingNote ?? null,
      s.createdAt ?? null,
    ],
  );
  return rows[0]!.id;
}

type LineString = { type: 'LineString'; coordinates: LngLat[] };

/**
 * Shortest path by length between the road vertices nearest two points, along the whole
 * road network (no dots, one-way streets respected). Builds reference routes for tests.
 * Ported from the M0 spike (`plainShortestPath`).
 */
export async function plainShortestPath(db: Queryable, a: LngLat, b: LngLat): Promise<LineString | null> {
  const { rows } = await db.query<{ geometry: LineString | null }>(
    `WITH s AS (SELECT id FROM roads.ways_vertices_pgr ORDER BY the_geom <-> ST_SetSRID(ST_MakePoint($1, $2), 4326) LIMIT 1),
          t AS (SELECT id FROM roads.ways_vertices_pgr ORDER BY the_geom <-> ST_SetSRID(ST_MakePoint($3, $4), 4326) LIMIT 1),
          route AS (
            SELECT d.path_seq, d.node, d.edge FROM pgr_dijkstra(
              'SELECT gid AS id, source, target,
                      CASE WHEN cost < 0 THEN -1 ELSE length_m END AS cost,
                      CASE WHEN reverse_cost < 0 THEN -1 ELSE length_m END AS reverse_cost
               FROM roads.ways',
              (SELECT id FROM s), (SELECT id FROM t), directed => true) d
            WHERE d.edge <> -1)
     SELECT ST_AsGeoJSON(ST_MakeLine(CASE WHEN w.source = r.node THEN w.the_geom ELSE ST_Reverse(w.the_geom) END
                                     ORDER BY r.path_seq), 6)::json AS geometry
     FROM route r JOIN roads.ways w ON w.gid = r.edge`,
    [a[0], a[1], b[0], b[1]],
  );
  return rows[0]?.geometry ?? null;
}

/** Points along `line` at `metres` from its start (geography, so metres are real metres). */
export async function pointsAlong(db: Queryable, line: LineString, metres: number[]): Promise<LngLat[]> {
  const { rows } = await db.query<{ at: LngLat }>(
    `WITH l AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)::geography AS g)
     SELECT (ST_AsGeoJSON(ST_LineInterpolatePoint(l.g, LEAST(1, GREATEST(0, m / ST_Length(l.g))))::geometry, 7)::json
             -> 'coordinates') AS at
     FROM l, unnest($2::float8[]) WITH ORDINALITY AS u(m, ord)
     ORDER BY ord`,
    [JSON.stringify(line), metres],
  );
  return rows.map((r) => r.at);
}

/** A line's length in metres. */
export async function lengthM(db: Queryable, line: LineString): Promise<number> {
  const { rows } = await db.query<{ m: number }>(
    'SELECT ST_Length(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)::geography)::float8 AS m',
    [JSON.stringify(line)],
  );
  return rows[0]!.m;
}

/** Distance in metres between two points. */
export async function distanceM(db: Queryable, a: LngLat, b: LngLat): Promise<number> {
  const { rows } = await db.query<{ m: number }>(
    `SELECT ST_Distance(ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
                        ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography)::float8 AS m`,
    [a[0], a[1], b[0], b[1]],
  );
  return rows[0]!.m;
}

/**
 * Length-weighted agreement between a computed path and a reference: the share of each
 * line's length lying within `toleranceM` of the other. Ported from the M0 spike.
 */
export async function matchScore(
  db: Queryable,
  result: LineString,
  reference: LineString,
  toleranceM = 10,
): Promise<{ resultInRef: number; refInResult: number }> {
  const { rows } = await db.query<{ result_in_ref: number | null; ref_in_result: number | null }>(
    `WITH a AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g),
          b AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) AS g)
     SELECT ST_Length(ST_Intersection(a.g, ST_Buffer(b.g::geography, $3)::geometry)::geography)
              / NULLIF(ST_Length(a.g::geography), 0) AS result_in_ref,
            ST_Length(ST_Intersection(b.g, ST_Buffer(a.g::geography, $3)::geometry)::geography)
              / NULLIF(ST_Length(b.g::geography), 0) AS ref_in_result
     FROM a, b`,
    [JSON.stringify(result), JSON.stringify(reference), toleranceM],
  );
  return { resultInRef: Number(rows[0]?.result_in_ref ?? 0), refInResult: Number(rows[0]?.ref_in_result ?? 0) };
}
