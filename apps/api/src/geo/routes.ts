// Reading routes: names (§4), the detail drawer (§6) and search (§8). Part of the `geo`
// module. Route names are built in TypeScript (`routeName` in @taxi/shared) from the
// parts these queries select, so the naming rule lives in one place.
import {
  SEARCH_LIMIT,
  endpointName,
  routeName,
  type EndpointParts,
  type LngLat,
  type Rank,
  type RouteDetail,
  type RouteHit,
} from '@taxi/shared';
import type { Queryable } from './index.ts';

/** Coordinates rounded to 6 decimals (about 0.1 m), as in the viewport responses. */
export const PRECISION = 6;

/**
 * Joins the end ranks of submission `s` as `ro` (origin) and `rd` (destination). A rank
 * end keeps its rank's name even after the rank is soft-deleted: rule 4 forbids deleting
 * a rank in use, so this only matters for content removed by an admin.
 */
export const END_RANKS_JOIN = `
  LEFT JOIN rank ro ON ro.id = s.origin_rank_id
  LEFT JOIN rank rd ON rd.id = s.destination_rank_id`;

/** The name parts of both ends, for `nameOf`. Needs END_RANKS_JOIN. */
export const NAME_PARTS = `
  ro.name AS origin_rank_name, s.origin_label, s.origin_street,
  rd.name AS destination_rank_name, s.destination_label, s.destination_street`;

/**
 * When the current submission `s` became current (§8 "updated"): when it was created, or
 * when the round it won closed, which is when the version it replaced went to history.
 */
export const UPDATED_AT = `greatest(s.created_at, (
  SELECT max(h.replaced_at) FROM submission h WHERE h.route_id = s.route_id AND h.state = 'history'))`;

export interface NameRow {
  origin_rank_name: string | null;
  origin_label: string | null;
  origin_street: string | null;
  destination_rank_name: string | null;
  destination_label: string | null;
  destination_street: string | null;
}

function ends(r: NameRow): [EndpointParts, EndpointParts] {
  return [
    { rankName: r.origin_rank_name, label: r.origin_label, street: r.origin_street },
    { rankName: r.destination_rank_name, label: r.destination_label, street: r.destination_street },
  ];
}

/** A route's display name from the NAME_PARTS of a row (§4). */
export function nameOf(r: NameRow): string {
  return routeName(...ends(r));
}

/** A database time ("05:30:00") as "HH:MM"; null stays null. */
export const hhmm = (t: string | null): string | null => (t === null ? null : t.slice(0, 5));

/**
 * The detail drawer (§6): a route's current submission, or null when the route doesn't
 * exist or its current submission is soft-deleted (rule 17).
 */
export async function routeById(db: Queryable, routeId: string): Promise<RouteDetail | null> {
  const { rows } = await db.query<
    NameRow & {
      route_id: string;
      submission_id: string;
      origin_rank_id: string | null;
      destination_rank_id: string | null;
      nickname: string | null;
      operating_start: string | null;
      operating_end: string | null;
      operating_note: string | null;
      fare_cents: number | null;
      fare_reported_at: Date | null;
      updated_at: Date;
      geometry: RouteDetail['geometry'];
      bbox: RouteDetail['bbox'];
    }
  >(
    `SELECT s.route_id, s.id AS submission_id, s.origin_rank_id, s.destination_rank_id, ${NAME_PARTS},
            s.nickname, s.operating_start::text, s.operating_end::text, s.operating_note,
            s.fare_cents, s.fare_reported_at, ${UPDATED_AT} AS updated_at,
            ST_AsGeoJSON(s.geometry, ${PRECISION})::json AS geometry,
            json_build_array(ST_XMin(s.geometry), ST_YMin(s.geometry), ST_XMax(s.geometry), ST_YMax(s.geometry)) AS bbox
     FROM submission s ${END_RANKS_JOIN}
     WHERE s.route_id = $1 AND s.state = 'current' AND s.deleted_at IS NULL`,
    [routeId],
  );
  const row = rows[0];
  if (!row) return null;
  const [origin, destination] = ends(row);
  return {
    routeId: row.route_id,
    submissionId: row.submission_id,
    name: routeName(origin, destination),
    origin: { name: endpointName(origin, 'origin'), rankId: row.origin_rank_id },
    destination: { name: endpointName(destination, 'destination'), rankId: row.destination_rank_id },
    nickname: row.nickname,
    operatingStart: hhmm(row.operating_start),
    operatingEnd: hhmm(row.operating_end),
    operatingNote: row.operating_note,
    fareCents: row.fare_cents,
    fareReportedAt: row.fare_reported_at?.toISOString() ?? null,
    updatedAt: row.updated_at.toISOString(),
    geometry: row.geometry,
    bbox: row.bbox,
  };
}

/** The routes whose current submission (not deleted) starts or ends at a rank, by name (§6). */
export async function routesAtRank(db: Queryable, rankId: string): Promise<{ routeId: string; name: string }[]> {
  const { rows } = await db.query<NameRow & { route_id: string }>(
    `SELECT s.route_id, ${NAME_PARTS}
     FROM submission s ${END_RANKS_JOIN}
     WHERE s.state = 'current' AND s.deleted_at IS NULL
       AND (s.origin_rank_id = $1 OR s.destination_rank_id = $1)`,
    [rankId],
  );
  return rows
    .map((r) => ({ routeId: r.route_id, name: nameOf(r) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.routeId.localeCompare(b.routeId));
}

/** `%word%` ILIKE patterns for each word of a query, with LIKE's wildcards escaped. */
export function wordPatterns(q: string): string[] {
  return q
    .split(' ')
    .filter(Boolean)
    .map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
}

/**
 * Ranks by name (§8): every word of the query appears in the name, or the name is
 * similar to it (pg_trgm word similarity, for typos). Both use the GIN trigram index.
 * Best matches first. Soft-deleted ranks are left out.
 */
export async function searchRanks(db: Queryable, q: string): Promise<Rank[]> {
  const { rows } = await db.query<{ rank_id: string; name: string; location: LngLat }>(
    `SELECT r.id AS rank_id, r.name, (ST_AsGeoJSON(r.location, ${PRECISION})::json -> 'coordinates') AS location
     FROM rank r
     WHERE r.deleted_at IS NULL AND (r.name ILIKE ALL($2::text[]) OR $1 <% r.name)
     ORDER BY word_similarity($1, r.name) DESC, r.name, r.id
     LIMIT ${SEARCH_LIMIT}`,
    [q, wordPatterns(q)],
  );
  return rows.map((r) => ({ rankId: r.rank_id, name: r.name, location: r.location }));
}

/**
 * Routes by origin or destination name (rank name, roadside label or street) or nickname
 * (§8), over current submissions that aren't deleted. Matched like ranks. At v1 scale
 * (thousands of routes) the scan needs no index of its own.
 */
export async function searchRoutes(db: Queryable, q: string): Promise<RouteHit[]> {
  const { rows } = await db.query<NameRow & { route_id: string; nickname: string | null }>(
    `WITH t AS (
       SELECT s.route_id, s.nickname, ${NAME_PARTS},
              concat_ws(' ', ro.name, s.origin_label, s.origin_street,
                             rd.name, s.destination_label, s.destination_street, s.nickname) AS text
       FROM submission s ${END_RANKS_JOIN}
       WHERE s.state = 'current' AND s.deleted_at IS NULL)
     SELECT * FROM t
     WHERE t.text ILIKE ALL($2::text[]) OR $1 <% t.text
     ORDER BY word_similarity($1, t.text) DESC, t.route_id
     LIMIT ${SEARCH_LIMIT}`,
    [q, wordPatterns(q)],
  );
  return rows.map((r) => ({ routeId: r.route_id, name: nameOf(r), nickname: r.nickname }));
}
