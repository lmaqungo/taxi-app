// Search (spec §8): ranks by name and routes by end name or nickname. Places come from
// MapTiler's geocoding in the browser, not from the api.
import { z } from 'zod';
import { SEARCH_MAX_CHARS, SEARCH_MIN_CHARS } from './limits.ts';
import { RankSchema } from './ranks.ts';

/** Query of GET /api/search: trimmed, inner whitespace collapsed, 2–100 characters. */
export const SearchQuerySchema = z.object({
  q: z
    .string()
    .transform((s) => s.trim().replace(/\s+/gu, ' '))
    .pipe(z.string().min(SEARCH_MIN_CHARS).max(SEARCH_MAX_CHARS)),
});
export type SearchQuery = z.input<typeof SearchQuerySchema>;

/** A route found by search: its display name (§4) and nickname. */
export const RouteHitSchema = z.object({ routeId: z.uuid(), name: z.string(), nickname: z.string().nullable() });
export type RouteHit = z.infer<typeof RouteHitSchema>;

/** GET /api/search: the best matches first, at most SEARCH_LIMIT of each. */
export const SearchResponseSchema = z.object({ ranks: z.array(RankSchema), routes: z.array(RouteHitSchema) });
export type SearchResponse = z.infer<typeof SearchResponseSchema>;

/** True when a query is long enough to search (§8 [S]). */
export function isSearchable(q: string): boolean {
  return q.trim().replace(/\s+/gu, ' ').length >= SEARCH_MIN_CHARS;
}

/**
 * The parts of a MapTiler geocoding response (GeoJSON) that place search uses (§8). The
 * browser calls MapTiler directly; this only checks what comes back.
 */
export const GeocodingResponseSchema = z.object({
  features: z.array(
    z.object({
      id: z.string(),
      place_name: z.string(),
      center: z.tuple([z.number(), z.number()]),
      bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
    }),
  ),
});
