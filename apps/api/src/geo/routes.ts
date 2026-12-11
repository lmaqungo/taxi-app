// Reading routes: names (§4), the detail drawer with its versions and votes (§6) and search (§8). Part of the `geo`
// module. Route names are built in TypeScript (`routeName` in @taxi/shared) from the
// parts these queries select, so the naming rule lives in one place.
import {
  SEARCH_LIMIT,
  endpointName,
  routeName,
  routeStatus,
  type EndpointParts,
  type LngLat,
  type Rank,
  type RouteDetail,
  type RouteHit,
  type SubmissionDetail,
  type SubmissionResponse,
  type SubmissionView,
  type VoteValue,
} from '@taxi/shared';
import type { Queryable } from './index.ts';
import { NET_OF, ROUND_SCORE_OF } from './votes.ts';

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

/** The columns of a submission `s` as the drawer shows it. Needs END_RANKS_JOIN and `author`. */
const VIEW_COLUMNS = `
  s.id AS submission_id, s.route_id, s.state, s.author_id, author.name AS author_name, s.created_at,
  s.origin_rank_id, s.destination_rank_id, ${NAME_PARTS},
  s.nickname, s.operating_start::text, s.operating_end::text, s.operating_note,
  s.fare_cents, s.fare_reported_at,
  ST_AsGeoJSON(s.geometry, ${PRECISION})::json AS geometry,
  json_build_array(ST_XMin(s.geometry), ST_YMin(s.geometry), ST_XMax(s.geometry), ST_YMax(s.geometry)) AS bbox`;

const VIEW_FROM = `submission s JOIN "user" author ON author.id = s.author_id ${END_RANKS_JOIN}`;

type ViewRow = NameRow & {
  submission_id: string;
  route_id: string;
  state: SubmissionView['state'];
  author_id: string;
  author_name: string;
  created_at: Date;
  origin_rank_id: string | null;
  destination_rank_id: string | null;
  nickname: string | null;
  operating_start: string | null;
  operating_end: string | null;
  operating_note: string | null;
  fare_cents: number | null;
  fare_reported_at: Date | null;
  geometry: SubmissionView['geometry'];
  bbox: SubmissionView['bbox'];
};

function toView(row: ViewRow): SubmissionView {
  const [origin, destination] = ends(row);
  return {
    submissionId: row.submission_id,
    state: row.state,
    authorName: row.author_name,
    createdAt: row.created_at.toISOString(),
    name: routeName(origin, destination),
    origin: { name: endpointName(origin, 'origin'), rankId: row.origin_rank_id },
    destination: { name: endpointName(destination, 'destination'), rankId: row.destination_rank_id },
    nickname: row.nickname,
    operatingStart: hhmm(row.operating_start),
    operatingEnd: hhmm(row.operating_end),
    operatingNote: row.operating_note,
    fareCents: row.fare_cents,
    fareReportedAt: row.fare_reported_at?.toISOString() ?? null,
    geometry: row.geometry,
    bbox: row.bbox,
  };
}

/**
 * The detail drawer (§6): a route's current submission and, while a review round is open,
 * its pending updates, each with its scores and the caller's vote; and the version history,
 * newest first. `userId` is the signed-in caller, or null. Null when the route doesn't exist
 * or its current submission is soft-deleted (rule 17). Due rounds are closed by the caller
 * first (§7.4.7).
 */
export async function routeById(db: Queryable, routeId: string, userId: string | null): Promise<RouteDetail | null> {
  const { rows } = await db.query<
    ViewRow & {
      net: number;
      round_score: number | null;
      my_vote: VoteValue | null;
      updated_at: Date;
      round_started_at: Date | null;
      round_ends_at: Date | null;
    }
  >(
    `SELECT ${VIEW_COLUMNS}, ${NET_OF('s')} AS net, ${ROUND_SCORE_OF('s', 'r')} AS round_score,
            (SELECT v.value FROM vote v WHERE v.submission_id = s.id AND v.user_id = $2)::int AS my_vote,
            ${UPDATED_AT} AS updated_at, r.round_started_at, r.round_ends_at
     FROM route r JOIN ${VIEW_FROM} ON s.route_id = r.id
     WHERE r.id = $1 AND s.state IN ('current', 'pending') AND s.deleted_at IS NULL
     ORDER BY s.state, s.created_at, s.id`,
    [routeId, userId],
  );
  const currentRow = rows.find((r) => r.state === 'current');
  if (!currentRow) return null;

  const detail = (row: (typeof rows)[number]): SubmissionDetail => ({
    ...toView(row),
    net: row.net,
    roundScore: row.round_score,
    myVote: row.my_vote,
    mine: userId !== null && row.author_id === userId,
  });
  const current = detail(currentRow);
  const pending = rows.filter((r) => r.state === 'pending').map(detail);
  const round =
    currentRow.round_started_at && currentRow.round_ends_at
      ? { startedAt: currentRow.round_started_at.toISOString(), endsAt: currentRow.round_ends_at.toISOString() }
      : null;

  const history = await db.query<{ submission_id: string; author_name: string; created_at: Date; replaced_at: Date }>(
    `SELECT s.id AS submission_id, author.name AS author_name, s.created_at, s.replaced_at
     FROM submission s JOIN "user" author ON author.id = s.author_id
     WHERE s.route_id = $1 AND s.state = 'history' AND s.deleted_at IS NULL
     ORDER BY s.replaced_at DESC, s.id`,
    [routeId],
  );

  return {
    routeId,
    name: current.name,
    status: routeStatus({ net: current.net, roundScores: round ? [current, ...pending].map((s) => s.roundScore ?? 0) : null }),
    updatedAt: currentRow.updated_at.toISOString(),
    round,
    current,
    pending,
    history: history.rows.map((h) => ({
      submissionId: h.submission_id,
      authorName: h.author_name,
      createdAt: h.created_at.toISOString(),
      replacedAt: h.replaced_at.toISOString(),
    })),
  };
}

/**
 * One submission that isn't soft-deleted, to preview from the drawer (§6): mostly a
 * version-history entry (rule 8). Null when it doesn't exist or is deleted.
 */
export async function submissionById(db: Queryable, submissionId: string): Promise<SubmissionResponse | null> {
  const { rows } = await db.query<ViewRow>(`SELECT ${VIEW_COLUMNS} FROM ${VIEW_FROM} WHERE s.id = $1 AND s.deleted_at IS NULL`, [
    submissionId,
  ]);
  const row = rows[0];
  return row ? { ...toView(row), routeId: row.route_id } : null;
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
