// Seed and bench inserts with ready-made geometry. Part of the `geo` module so seed
// code writes no spatial SQL elsewhere. Real submissions (snapped, server-computed
// paths) arrive in M5; these functions trust their input and are not for user data.
import type { LngLat } from '@taxi/shared';
import type { Queryable } from './index.ts';

const POINT = (lng: string, lat: string) => `ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)`;
const GEOJSON = (param: string) => `ST_SetSRID(ST_GeomFromGeoJSON(${param}), 4326)`;

export interface SeedRank {
  id: string;
  name: string;
  location: LngLat;
  createdById: string;
}

/** Inserts or restores a rank with a fixed id. */
export async function upsertSeedRank(db: Queryable, rank: SeedRank): Promise<void> {
  await db.query(
    `INSERT INTO rank (id, name, location, created_by_id)
     VALUES ($1, $2, ${POINT('$3', '$4')}, $5)
     ON CONFLICT (id) DO UPDATE
       SET name = excluded.name, location = excluded.location,
           created_by_id = excluded.created_by_id, deleted_at = NULL`,
    [rank.id, rank.name, rank.location[0], rank.location[1], rank.createdById],
  );
}

export interface SeedRoute {
  routeId: string;
  submissionId: string;
  authorId: string;
  origin: LngLat;
  destination: LngLat;
  originRankId: string | null;
  destinationRankId: string | null;
  dots: LngLat[];
  geometry: LngLat[];
}

/**
 * Inserts or restores a route with a fixed id and its one current submission. Run it in
 * a transaction: the route is written first, with no current submission, until its
 * submission exists.
 */
export async function upsertSeedRoute(db: Queryable, r: SeedRoute): Promise<void> {
  await db.query('INSERT INTO route (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', [r.routeId]);
  await db.query(
    `INSERT INTO submission (id, route_id, author_id, state, origin, destination,
                             origin_rank_id, destination_rank_id, geometry, dots)
     VALUES ($1, $2, $3, 'current', ${POINT('$4', '$5')}, ${POINT('$6', '$7')}, $8, $9,
             ${GEOJSON('$10')}, ${GEOJSON('$11')})
     ON CONFLICT (id) DO UPDATE
       SET route_id = excluded.route_id, author_id = excluded.author_id, state = 'current',
           origin = excluded.origin, destination = excluded.destination,
           origin_rank_id = excluded.origin_rank_id, destination_rank_id = excluded.destination_rank_id,
           geometry = excluded.geometry, dots = excluded.dots, replaced_at = NULL, deleted_at = NULL`,
    [
      r.submissionId,
      r.routeId,
      r.authorId,
      r.origin[0],
      r.origin[1],
      r.destination[0],
      r.destination[1],
      r.originRankId,
      r.destinationRankId,
      JSON.stringify({ type: 'LineString', coordinates: r.geometry }),
      JSON.stringify({ type: 'MultiPoint', coordinates: r.dots }),
    ],
  );
  await db.query(
    `UPDATE route SET current_submission_id = $2, round_started_at = NULL, round_ends_at = NULL WHERE id = $1`,
    [r.routeId, r.submissionId],
  );
}

/**
 * Bench only: copies each template submission `copies` times, each copy moved by a random
 * offset that keeps it inside `bbox`, as new routes by `authorId`. Returns the route ids.
 */
export async function insertSyntheticRoutes(
  db: Queryable,
  opts: { templateSubmissionIds: string[]; copies: number; bbox: [number, number, number, number]; authorId: string },
): Promise<string[]> {
  const { rows } = await db.query<{ route_id: string }>(
    `WITH template AS (
       SELECT s.*, ST_XMin(s.geometry) AS x0, ST_XMax(s.geometry) AS x1,
              ST_YMin(s.geometry) AS y0, ST_YMax(s.geometry) AS y1
       FROM submission s WHERE s.id = ANY($1::uuid[])
     ),
     copy AS (
       SELECT t.*, gen_random_uuid() AS new_route_id, gen_random_uuid() AS new_submission_id,
              ($3::float8 + random() * (($5::float8 - $3::float8) - (t.x1 - t.x0))) - t.x0 AS dx,
              ($4::float8 + random() * (($6::float8 - $4::float8) - (t.y1 - t.y0))) - t.y0 AS dy
       FROM template t, generate_series(1, ceil($2::float8 / cardinality($1::uuid[]))::int) n
       LIMIT $2::int
     ),
     new_route AS (
       INSERT INTO route (id) SELECT new_route_id FROM copy RETURNING id
     ),
     new_submission AS (
       INSERT INTO submission (id, route_id, author_id, state, origin, destination, geometry, dots)
       SELECT c.new_submission_id, c.new_route_id, $7::text, 'current',
              ST_Translate(c.origin, c.dx, c.dy), ST_Translate(c.destination, c.dx, c.dy),
              ST_Translate(c.geometry, c.dx, c.dy), ST_Translate(c.dots, c.dx, c.dy)
       FROM copy c JOIN new_route r ON r.id = c.new_route_id
       RETURNING route_id
     )
     SELECT route_id FROM new_submission`,
    [opts.templateSubmissionIds, opts.copies, ...opts.bbox, opts.authorId],
  );
  const routeIds = rows.map((r) => r.route_id);
  // A separate statement: the CTE above cannot see the routes it inserts.
  await db.query(
    `UPDATE route SET current_submission_id = s.id
     FROM submission s WHERE s.route_id = route.id AND route.id = ANY($1::uuid[])`,
    [routeIds],
  );
  return routeIds;
}

/** Deletes routes with their submissions and votes: bench routes, test routes and e2e cleanup. Not for user data. */
export async function deleteRoutes(db: Queryable, routeIds: string[]): Promise<void> {
  await db.query('UPDATE route SET current_submission_id = NULL WHERE id = ANY($1::uuid[])', [routeIds]);
  await db.query(
    'DELETE FROM vote WHERE submission_id IN (SELECT id FROM submission WHERE route_id = ANY($1::uuid[]))',
    [routeIds],
  );
  await db.query('DELETE FROM submission WHERE route_id = ANY($1::uuid[])', [routeIds]);
  await db.query('DELETE FROM route WHERE id = ANY($1::uuid[])', [routeIds]);
}
