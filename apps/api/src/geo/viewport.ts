// Viewport reads for the public map (spec §6). Part of the `geo` module.
import type { Bbox, RanksResponse, RoutesResponse } from '@taxi/shared';
import type { Queryable } from './index.ts';

const ENVELOPE = 'ST_MakeEnvelope($1, $2, $3, $4, 4326)';

/** GeoJSON coordinates rounded to 6 decimals: about 0.1 m, more than the map can show. */
const PRECISION = 6;

/**
 * Every Route's current submission whose path crosses the bbox (rule 5). Soft-deleted
 * submissions are excluded (rule 17). The bbox test uses the GiST index on `geometry`.
 */
export async function routesInBbox(db: Queryable, bbox: Bbox): Promise<RoutesResponse> {
  const { rows } = await db.query<{ fc: RoutesResponse }>(
    `SELECT json_build_object(
              'type', 'FeatureCollection',
              'features', coalesce(json_agg(json_build_object(
                'type', 'Feature',
                'geometry', ST_AsGeoJSON(s.geometry, ${PRECISION})::json,
                'properties', json_build_object('routeId', s.route_id, 'submissionId', s.id)
              ) ORDER BY s.route_id), '[]'::json)
            ) AS fc
     FROM submission s
     WHERE s.state = 'current'
       AND s.deleted_at IS NULL
       AND s.geometry && ${ENVELOPE}`,
    bbox,
  );
  return rows[0]!.fc;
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
