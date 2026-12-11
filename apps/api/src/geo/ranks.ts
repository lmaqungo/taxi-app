// Rank reads and writes (spec §4, rule 4). Part of the `geo` module.
import type { LngLat, NearbyRank, Rank, RankDetail } from '@taxi/shared';
import type { Queryable } from './index.ts';
import { routesAtRank } from './routes.ts';

const POINT = (lng: string, lat: string) => `ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)`;

/** Coordinates rounded to 6 decimals (about 0.1 m), as in the viewport responses. */
const PRECISION = 6;

/**
 * How many nearest ranks (by the GiST index) are measured in metres. A higher number
 * than callers ever ask for, so a dense cluster of ranks can't hide one inside the radius.
 */
const KNN_CANDIDATES = 32;

/**
 * Ranks within `radiusM` metres of `at`, nearest first, at most `limit`, without
 * soft-deleted ones. The nearest ranks come from the GiST index (KNN, `<->`), then are
 * measured and filtered as geography in metres: degree distances are never compared.
 */
export async function ranksNear(db: Queryable, at: LngLat, radiusM: number, limit: number): Promise<NearbyRank[]> {
  const { rows } = await db.query<{ rank_id: string; name: string; location: LngLat; distance_m: number }>(
    `WITH pt AS (SELECT ${POINT('$1', '$2')} AS g),
     candidate AS (
       SELECT r.id, r.name, r.location
       FROM rank r, pt
       WHERE r.deleted_at IS NULL
       ORDER BY r.location <-> pt.g
       LIMIT ${KNN_CANDIDATES}
     ),
     measured AS (
       SELECT c.*, ST_Distance(c.location::geography, pt.g::geography) AS distance_m
       FROM candidate c, pt
     )
     SELECT id AS rank_id, name,
            (ST_AsGeoJSON(location, ${PRECISION})::json -> 'coordinates') AS location,
            round(distance_m::numeric, 1)::float8 AS distance_m
     FROM measured
     WHERE distance_m <= $3
     ORDER BY distance_m, id
     LIMIT $4`,
    [at[0], at[1], radiusM, limit],
  );
  return rows.map((r) => ({ rankId: r.rank_id, name: r.name, location: r.location, distanceM: r.distance_m }));
}

/** The locations of the given ranks that exist and aren't soft-deleted. */
export async function rankLocations(db: Queryable, rankIds: string[]): Promise<Map<string, LngLat>> {
  const { rows } = await db.query<{ rank_id: string; location: LngLat }>(
    `SELECT r.id AS rank_id, (ST_AsGeoJSON(r.location, ${PRECISION})::json -> 'coordinates') AS location
     FROM rank r WHERE r.id = ANY($1::uuid[]) AND r.deleted_at IS NULL`,
    [rankIds],
  );
  return new Map(rows.map((r) => [r.rank_id, r.location]));
}

/** Inserts a rank. Callers validate the name, coverage and rule 4 first. */
export async function insertRank(
  db: Queryable,
  rank: { name: string; location: LngLat; createdById: string },
): Promise<Rank> {
  const { rows } = await db.query<{ rank_id: string; name: string; location: LngLat }>(
    `INSERT INTO rank (id, name, location, created_by_id)
     VALUES (gen_random_uuid(), $1, ${POINT('$2', '$3')}, $4)
     RETURNING id AS rank_id, name, (ST_AsGeoJSON(location, ${PRECISION})::json -> 'coordinates') AS location`,
    [rank.name, rank.location[0], rank.location[1], rank.createdById],
  );
  const row = rows[0]!;
  return { rankId: row.rank_id, name: row.name, location: row.location };
}

/**
 * A rank that isn't soft-deleted, with how many routes use it (distinct routes with a
 * submission, not soft-deleted, in any state, that starts or ends at it: rule 4) and the
 * routes whose current submission starts or ends there (§6). Null when missing.
 */
export async function rankById(db: Queryable, rankId: string): Promise<RankDetail | null> {
  const { rows } = await db.query<{ rank_id: string; name: string; location: LngLat; route_count: number }>(
    `SELECT r.id AS rank_id, r.name,
            (ST_AsGeoJSON(r.location, ${PRECISION})::json -> 'coordinates') AS location,
            (SELECT count(DISTINCT s.route_id)::int FROM submission s
             WHERE s.deleted_at IS NULL
               AND (s.origin_rank_id = r.id OR s.destination_rank_id = r.id)) AS route_count
     FROM rank r
     WHERE r.id = $1 AND r.deleted_at IS NULL`,
    [rankId],
  );
  const row = rows[0];
  if (!row) return null;
  const routes = await routesAtRank(db, rankId);
  return { rankId: row.rank_id, name: row.name, location: row.location, routeCount: row.route_count, routes };
}
