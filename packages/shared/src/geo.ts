import { z } from 'zod';

/**
 * A position as [longitude, latitude] (GeoJSON order, SRID 4326), bounded to
 * South Africa so swapped coordinates or typos fail loudly.
 */
export const LngLatSchema = z.tuple([
  z.number().min(16).max(33), // longitude
  z.number().min(-35).max(-22), // latitude
]);
export type LngLat = z.infer<typeof LngLatSchema>;

/** A GeoJSON Point inside South Africa. */
export const PointSchema = z.object({
  type: z.literal('Point'),
  coordinates: LngLatSchema,
});
export type Point = z.infer<typeof PointSchema>;
