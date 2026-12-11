// Test-only fixture inserts. They live in the `geo` module so that tests never write
// spatial SQL anywhere else. Not for application code: the real rank and submission
// writes are `geo/ranks.ts` and (from M5) the submission path computation.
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
  fareCents?: number | null;
  fareReportedAt?: Date | null;
  replacedAt?: Date | null;
  deletedAt?: Date | null;
}

/** A straight two-point path from origin to destination, with no dots. */
export async function insertTestSubmission(db: Queryable, s: TestSubmission): Promise<string> {
  const origin = s.origin ?? [28.0473, -26.2041];
  const destination = s.destination ?? [28.0567, -26.1929];
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO submission (id, route_id, author_id, state, origin, destination, geometry, dots,
                             origin_rank_id, destination_rank_id, fare_cents, fare_reported_at, replaced_at, deleted_at)
     VALUES (gen_random_uuid(), $1, $2, $3::submission_state, ${POINT('$4', '$5')}, ${POINT('$6', '$7')},
             ST_MakeLine(${POINT('$4', '$5')}, ${POINT('$6', '$7')}),
             ST_SetSRID('MULTIPOINT EMPTY'::geometry, 4326),
             $8, $9, $10, $11, $12, $13)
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
    ],
  );
  return rows[0]!.id;
}
