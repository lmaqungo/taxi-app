import { z } from 'zod';
import { MAX_BBOX_SPAN_DEG } from './limits.ts';
import { RouteStatusSchema } from './votes.ts';

/** [west, south, east, north] in degrees, SRID 4326. */
export type Bbox = [west: number, south: number, east: number, north: number];

const lng = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);

/** A bounding box as a tuple, west < east and south < north, at most MAX_BBOX_SPAN_DEG per side. */
export const BboxSchema = z
  .tuple([lng, lat, lng, lat])
  .refine(([w, , e]) => w < e, 'west must be less than east')
  .refine(([, s, , n]) => s < n, 'south must be less than north')
  .refine(
    ([w, s, e, n]) => e - w <= MAX_BBOX_SPAN_DEG && n - s <= MAX_BBOX_SPAN_DEG,
    `each side may span at most ${MAX_BBOX_SPAN_DEG} degrees`,
  )
  .transform((b): Bbox => b);

/** The same bounding box as a query-string value, "west,south,east,north". */
export const BboxParamSchema = z
  .string()
  .regex(/^-?[\d.]+(,-?[\d.]+){3}$/, 'bbox must be "west,south,east,north"')
  .transform((s) => s.split(',').map(Number))
  .pipe(BboxSchema);

/** Query of GET /api/routes and GET /api/ranks. */
export const ViewportQuerySchema = z.object({ bbox: BboxParamSchema });
export type ViewportQuery = z.infer<typeof ViewportQuerySchema>;

/** Formats a bounding box for the `bbox` query parameter. */
export function formatBbox(bbox: Bbox): string {
  return bbox.join(',');
}

// Responses use [lng, lat] without the South Africa bounds of LngLatSchema: they are
// produced by the server, and a route near the border may cross it.
const Position = z.tuple([z.number(), z.number()]);

const RouteFeatureSchema = z.object({
  type: z.literal('Feature'),
  geometry: z.object({ type: z.literal('LineString'), coordinates: z.array(Position).min(2) }),
  // What the map needs without fetching each route: its name (hover tag, "Routes here")
  // and the fields the filters and line styles read (§8, §11). Times are "HH:MM" SAST;
  // updatedAt is ISO 8601; status is computed from the votes (§5).
  properties: z.object({
    routeId: z.uuid(),
    submissionId: z.uuid(),
    name: z.string(),
    originRankId: z.uuid().nullable(),
    destinationRankId: z.uuid().nullable(),
    operatingStart: z.string().nullable(),
    operatingEnd: z.string().nullable(),
    fareCents: z.number().int().nullable(),
    updatedAt: z.string(),
    status: RouteStatusSchema,
  }),
});
export type RouteFeature = z.infer<typeof RouteFeatureSchema>;
export type RouteProperties = RouteFeature['properties'];

/** GET /api/routes: each Route's current submission in the bbox (spec §6). */
export const RoutesResponseSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(RouteFeatureSchema),
});
export type RoutesResponse = z.infer<typeof RoutesResponseSchema>;

const RankFeatureSchema = z.object({
  type: z.literal('Feature'),
  geometry: z.object({ type: z.literal('Point'), coordinates: Position }),
  properties: z.object({ rankId: z.uuid(), name: z.string() }),
});

/** GET /api/ranks: the ranks in the bbox (spec §6). */
export const RanksResponseSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(RankFeatureSchema),
});
export type RanksResponse = z.infer<typeof RanksResponseSchema>;
