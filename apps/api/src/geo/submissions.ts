// Writing new routes (spec §7.1.9) and their street names (§4). Part of the `geo` module.
import type { LngLat } from '@taxi/shared';
import type { Queryable } from './index.ts';

export interface NewRoute {
  authorId: string;
  /** The server-computed path (rule 10): its first and last points are the origin and destination (rule 9). */
  geometry: { type: 'LineString'; coordinates: LngLat[] };
  /** The points between the first and the last, as tapped (rank dots at their rank). */
  dots: LngLat[];
  originRankId: string | null;
  destinationRankId: string | null;
  originLabel: string | null;
  destinationLabel: string | null;
  /** The nearest named street at a roadside end (null for a rank end), from the snap (§4). */
  originStreet: string | null;
  destinationStreet: string | null;
  nickname: string | null;
  operatingStart: string | null;
  operatingEnd: string | null;
  operatingNote: string | null;
  fareCents: number | null;
}

/**
 * Inserts a new Route with `r` as its current submission (§7.1.9). Run it in a transaction:
 * the route is written first, with no current submission, until its submission exists.
 * Origin and destination are taken from the path itself, so rule 9 holds by construction.
 * A fare is stored with the time it was reported (rule 13). The database enforces rule 1
 * (endpoints at least 50 m apart, two rank ends differ) and the label rules.
 */
export async function insertRoute(db: Queryable, r: NewRoute): Promise<{ routeId: string; submissionId: string }> {
  const { rows } = await db.query<{ route_id: string; submission_id: string }>(
    `WITH g AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) AS line),
     new_route AS (INSERT INTO route (id) VALUES (gen_random_uuid()) RETURNING id)
     INSERT INTO submission (id, route_id, author_id, state, origin, destination, geometry, dots,
                             origin_rank_id, destination_rank_id, origin_label, destination_label,
                             origin_street, destination_street, nickname, operating_start, operating_end, operating_note,
                             fare_cents, fare_reported_at)
     SELECT gen_random_uuid(), new_route.id, $1, 'current', ST_StartPoint(g.line), ST_EndPoint(g.line), g.line,
            ST_SetSRID(ST_GeomFromGeoJSON($3), 4326),
            $4, $5, $6, $7, $13, $14, $8, $9::time, $10::time, $11,
            $12::int, CASE WHEN $12::int IS NULL THEN NULL ELSE now() END
     FROM g, new_route
     RETURNING route_id, id AS submission_id`,
    [
      r.authorId,
      JSON.stringify(r.geometry),
      JSON.stringify({ type: 'MultiPoint', coordinates: r.dots }),
      r.originRankId,
      r.destinationRankId,
      r.originLabel,
      r.destinationLabel,
      r.nickname,
      r.operatingStart,
      r.operatingEnd,
      r.operatingNote,
      r.fareCents,
      r.originStreet,
      r.destinationStreet,
    ],
  );
  const row = rows[0]!;
  await db.query('UPDATE route SET current_submission_id = $2 WHERE id = $1', [row.route_id, row.submission_id]);
  return { routeId: row.route_id, submissionId: row.submission_id };
}

/** How many nearest streets (by the GiST index) are looked at for a name, as in the snap (§7.3.1). */
const STREET_CANDIDATES = 8;

/** The nearest named street to the point column `col` of submission `s`, or null. */
const nearestStreet = (col: string) => `(
  SELECT k.name FROM (
    SELECT w.name, w.the_geom FROM roads.ways w ORDER BY w.the_geom <-> s.${col} LIMIT ${STREET_CANDIDATES}) k
  WHERE k.name IS NOT NULL
  ORDER BY ST_Distance(k.the_geom::geography, s.${col}::geography)
  LIMIT 1)`;

/**
 * Records the nearest named street at every roadside end that has none yet (§4), e.g.
 * routes saved before streets were stored, or seeded ones. Idempotent; run by the seed.
 * Does nothing until the roads are imported. Returns how many ends were filled.
 */
export async function fillMissingStreets(db: Queryable): Promise<number> {
  const { rows } = await db.query<{ present: boolean }>(`SELECT to_regclass('roads.ways') IS NOT NULL AS present`);
  if (!rows[0]?.present) return 0;
  const origin = await db.query(
    `UPDATE submission s SET origin_street = ${nearestStreet('origin')}
     WHERE s.origin_rank_id IS NULL AND s.origin_street IS NULL AND ${nearestStreet('origin')} IS NOT NULL`,
  );
  const destination = await db.query(
    `UPDATE submission s SET destination_street = ${nearestStreet('destination')}
     WHERE s.destination_rank_id IS NULL AND s.destination_street IS NULL AND ${nearestStreet('destination')} IS NOT NULL`,
  );
  return (origin.rowCount ?? 0) + (destination.rowCount ?? 0);
}
