// Writing new routes (spec §7.1.9), route updates (§7.4) and their street names (§4). Part of
// the `geo` module.
import type { LngLat } from '@taxi/shared';
import type { Queryable } from './index.ts';

/** A submission to write: a new route's first version (§7.1.9) or a route update (§7.4). */
export interface NewSubmission {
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
 * Inserts one submission of route `routeId`. Origin and destination are taken from the path
 * itself, so rule 9 holds by construction. The database enforces rule 1 (endpoints at least
 * 50 m apart, two rank ends differ) and the label and fare rules.
 */
async function insertSubmission(
  db: Queryable,
  routeId: string,
  state: 'current' | 'pending',
  r: NewSubmission,
  fareReportedAt: Date | null,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `WITH g AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) AS line)
     INSERT INTO submission (id, route_id, author_id, state, origin, destination, geometry, dots,
                             origin_rank_id, destination_rank_id, origin_label, destination_label,
                             origin_street, destination_street, nickname, operating_start, operating_end, operating_note,
                             fare_cents, fare_reported_at)
     SELECT gen_random_uuid(), $16::uuid, $1, $15::submission_state, ST_StartPoint(g.line), ST_EndPoint(g.line), g.line,
            ST_SetSRID(ST_GeomFromGeoJSON($3), 4326),
            $4, $5, $6, $7, $13, $14, $8, $9::time, $10::time, $11, $12::int, $17
     FROM g
     RETURNING id`,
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
      state,
      routeId,
      r.fareCents === null ? null : fareReportedAt,
    ],
  );
  return rows[0]!.id;
}

/**
 * Inserts a new Route with `r` as its current submission (§7.1.9). Run it in a transaction:
 * the route is written first, with no current submission, until its submission exists.
 * A fare is stored with the time it was reported, `now` (rule 13).
 */
export async function insertRoute(db: Queryable, r: NewSubmission, now: Date): Promise<{ routeId: string; submissionId: string }> {
  const route = await db.query<{ id: string }>('INSERT INTO route (id) VALUES (gen_random_uuid()) RETURNING id');
  const routeId = route.rows[0]!.id;
  const submissionId = await insertSubmission(db, routeId, 'current', r, now);
  await db.query('UPDATE route SET current_submission_id = $2 WHERE id = $1', [routeId, submissionId]);
  return { routeId, submissionId };
}

/**
 * Adds `r` as a pending route update to route `routeId` (§7.4.4, rule 6). The first pending
 * update opens a review round that closes `roundDays` later; later ones join it (rule 7).
 * Run it in a transaction: the route row is locked so two updates can't both open a round.
 * A fare equal to the current submission's keeps its reported date; any other fare is
 * reported `now` (rule 13). Null when the route doesn't exist or its current submission is
 * soft-deleted. The caller closes a due round first.
 */
export async function insertUpdate(
  db: Queryable,
  routeId: string,
  r: NewSubmission,
  { now, roundDays }: { now: Date; roundDays: number },
): Promise<{ submissionId: string; roundEndsAt: Date } | null> {
  const { rows } = await db.query<{ round_ends_at: Date | null; fare_cents: number | null; fare_reported_at: Date | null }>(
    `SELECT r.round_ends_at, c.fare_cents, c.fare_reported_at
     FROM route r JOIN submission c ON c.id = r.current_submission_id
     WHERE r.id = $1 AND c.deleted_at IS NULL
     FOR UPDATE OF r`,
    [routeId],
  );
  const route = rows[0];
  if (!route) return null;

  const fareReportedAt = r.fareCents !== null && r.fareCents === route.fare_cents ? route.fare_reported_at : now;
  const submissionId = await insertSubmission(db, routeId, 'pending', r, fareReportedAt);
  let roundEndsAt = route.round_ends_at;
  if (roundEndsAt === null) {
    roundEndsAt = new Date(now.getTime() + roundDays * 24 * 60 * 60 * 1000);
    await db.query('UPDATE route SET round_started_at = $2, round_ends_at = $3 WHERE id = $1', [routeId, now, roundEndsAt]);
  }
  return { submissionId, roundEndsAt };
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
