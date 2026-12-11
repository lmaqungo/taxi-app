import { z } from 'zod';
import { LngLatSchema } from './geo.ts';
import { RANK_NAME_MAX, RANK_NAME_MIN } from './limits.ts';

/**
 * A rank's name (spec §4 [S]): trimmed, inner whitespace collapsed to single spaces,
 * 3–60 characters, at least one letter, no control characters. Not unique.
 */
export const RankNameSchema = z
  .string()
  .transform((s) => s.trim().replace(/\s+/gu, ' '))
  .pipe(
    z
      .string()
      .min(RANK_NAME_MIN, `Rank name must be at least ${RANK_NAME_MIN} characters`)
      .max(RANK_NAME_MAX, `Rank name must be at most ${RANK_NAME_MAX} characters`)
      .regex(/^\P{Cc}+$/u, 'Rank name may not contain control characters')
      .regex(/\p{L}/u, 'Rank name needs at least one letter'),
  );

/** A position as a query-string value, "lng,lat", bounded like LngLatSchema. */
export const LngLatParamSchema = z
  .string()
  .regex(/^-?[\d.]+,-?[\d.]+$/, 'must be "lng,lat"')
  .transform((s) => s.split(',').map(Number))
  .pipe(LngLatSchema);

/** Formats a position for a "lng,lat" query parameter. */
export function formatLngLat([lng, lat]: readonly [number, number]): string {
  return `${lng},${lat}`;
}

/** Query of GET /api/ranks/nearby. */
export const NearbyRanksQuerySchema = z.object({ at: LngLatParamSchema });

// Responses use [lng, lat] without the South Africa bounds: they are produced by the server.
const Position = z.tuple([z.number(), z.number()]);

/** A rank as the api returns it. Never carries its creator (spec §9: no emails). */
export const RankSchema = z.object({
  rankId: z.uuid(),
  name: z.string(),
  location: Position,
});
export type Rank = z.infer<typeof RankSchema>;

export const NearbyRankSchema = RankSchema.extend({ distanceM: z.number().nonnegative() });
export type NearbyRank = z.infer<typeof NearbyRankSchema>;

/** GET /api/ranks/nearby: ranks within RANK_DUPLICATE_RADIUS_M, nearest first. */
export const NearbyRanksResponseSchema = z.object({ ranks: z.array(NearbyRankSchema) });
export type NearbyRanksResponse = z.infer<typeof NearbyRanksResponseSchema>;

/**
 * Body of POST /api/ranks. `confirmDuplicate` is the user's explicit confirmation that
 * they want a new rank even though one exists within RANK_DUPLICATE_RADIUS_M (rule 4).
 */
export const CreateRankSchema = z.object({
  name: RankNameSchema,
  location: LngLatSchema,
  confirmDuplicate: z.boolean().default(false),
});
export type CreateRank = z.input<typeof CreateRankSchema>;

/** The 409 body of POST /api/ranks when ranks are nearby and the duplicate wasn't confirmed. */
export const RankNearbyErrorSchema = z.object({
  error: z.literal('rank nearby'),
  details: z.object({ ranks: z.array(NearbyRankSchema) }),
});

/** Path parameter of /api/ranks/:rankId. */
export const RankParamsSchema = z.object({ rankId: z.uuid() });

/**
 * GET /api/ranks/:rankId: the rank dialog (§6, §7.6). `routeCount` counts routes with a
 * submission (not deleted, any state) that starts or ends at it: rule 4 refuses deleting
 * those. `routes` lists the routes whose current submission starts or ends there (§6).
 */
export const RankDetailSchema = RankSchema.extend({
  routeCount: z.number().int().nonnegative(),
  routes: z.array(z.object({ routeId: z.uuid(), name: z.string() })),
});
export type RankDetail = z.infer<typeof RankDetailSchema>;

/** Body of PATCH /api/ranks/:rankId (§7.6). */
export const UpdateRankSchema = z.object({ name: RankNameSchema });
export type UpdateRank = z.input<typeof UpdateRankSchema>;
