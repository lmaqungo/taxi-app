import { z } from 'zod';

/** GET /api/health */
export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  db: z.object({
    postgis: z.string(),
    pgrouting: z.string(),
    /** Null until the road network has been imported (`pnpm roads:import`). */
    roads: z.object({ edges: z.number().int(), vertices: z.number().int() }).nullable(),
  }),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
