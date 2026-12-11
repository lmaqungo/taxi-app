// Viewport reads for the public map (spec §6). Part of the `geo` module.
import type { Bbox, RanksResponse, RouteFeature, RoutesResponse } from '@taxi/shared';
import type { Queryable } from './index.ts';
import { END_RANKS_JOIN, NAME_PARTS, PRECISION, UPDATED_AT, hhmm, nameOf, type NameRow } from './routes.ts';

const ENVELOPE = 'ST_MakeEnvelope($1, $2, $3, $4, 4326)';

/**
 * Every Route's current submission whose path crosses the bbox (rule 5), with the name and
 * the fields the map's filters read (§8). Soft-deleted submissions are excluded (rule 17).
 * The bbox test uses the GiST index on `geometry`.
 */
export async function routesInBbox(db: Queryable, bbox: Bbox): Promise<RoutesResponse> {
  const { rows } = await db.query<
    NameRow & {
      route_id: string;
      submission_id: string;
      origin_rank_id: string | null;
      destination_rank_id: string | null;
      operating_start: string | null;
      operating_end: string | null;
      fare_cents: number | null;
      updated_at: Date;
      geometry: RouteFeature['geometry'];
    }
  >(
    `SELECT s.route_id, s.id AS submission_id, s.origin_rank_id, s.destination_rank_id, ${NAME_PARTS},
            s.operating_start::text, s.operating_end::text, s.fare_cents, ${UPDATED_AT} AS updated_at,
            ST_AsGeoJSON(s.geometry, ${PRECISION})::json AS geometry
     FROM submission s ${END_RANKS_JOIN}
     WHERE s.state = 'current'
       AND s.deleted_at IS NULL
       AND s.geometry && ${ENVELOPE}
     ORDER BY s.route_id`,
    bbox,
  );
  return {
    type: 'FeatureCollection',
    features: rows.map((r) => ({
      type: 'Feature',
      geometry: r.geometry,
      properties: {
        routeId: r.route_id,
        submissionId: r.submission_id,
        name: nameOf(r),
        originRankId: r.origin_rank_id,
        destinationRankId: r.destination_rank_id,
        operatingStart: hhmm(r.operating_start),
        operatingEnd: hhmm(r.operating_end),
        fareCents: r.fare_cents,
        updatedAt: r.updated_at.toISOString(),
      },
    })),
  };
}

/** Ranks inside the bbox, excluding soft-deleted ones. */
export async function ranksInBbox(db: Queryable, bbox: Bbox): Promise<RanksResponse> {
  const { rows } = await db.query<{ fc: RanksResponse }>(
    `SELECT json_build_object(
              'type', 'FeatureCollection',
              'features', coalesce(json_agg(json_build_object(
                'type', 'Feature',
                'geometry', ST_AsGeoJSON(r.location, ${PRECISION})::json,
                'properties', json_build_object('rankId', r.id, 'name', r.name)
              ) ORDER BY r.id), '[]'::json)
            ) AS fc
     FROM rank r
     WHERE r.deleted_at IS NULL
       AND r.location && ${ENVELOPE}`,
    bbox,
  );
  return rows[0]!.fc;
}
