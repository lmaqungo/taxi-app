import { z } from 'zod';

/** [lng, lat], roughly bounded to South Africa so typos fail loudly. */
export const LngLatSchema = z.tuple([z.number().min(16).max(33), z.number().min(-35).max(-22)]);
export type LngLat = z.infer<typeof LngLatSchema>;

const Ring = z.array(LngLatSchema).min(4).max(20_000);

export const PaintedAreaSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Polygon'), coordinates: z.array(Ring).min(1).max(500) }),
  z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(Ring).min(1).max(500)).min(1).max(500) }),
]);
export type PaintedArea = z.infer<typeof PaintedAreaSchema>;

/** Tunable §7.3 thresholds. Defaults are the spec's [S] starting values. */
export const PathParamsSchema = z.object({
  coverage: z.number().gt(0).max(1).default(0.6),
  penalty: z.number().min(1).max(1000).default(20),
  gapTolerance: z.number().min(0).max(1).default(0.15),
  marginM: z.number().min(0).max(5000).default(500),
  mode: z.enum(['soft', 'hard']).default('soft'),
  /** 'bbox' is spec §7.3.2 as written; 'corridor' is the M0 alternative being measured. */
  search: z.enum(['bbox', 'corridor']).default('bbox'),
  /** 'vertex' is spec §7.3.2 as written (nearest junction); 'edge' routes from/to the pins themselves (M0 experiment). */
  snap: z.enum(['vertex', 'edge']).default('vertex'),
});
export type PathParams = z.infer<typeof PathParamsSchema>;

export const CoveredRequestSchema = z.object({
  area: PaintedAreaSchema,
  coverage: PathParamsSchema.shape.coverage,
});

export const PathRequestSchema = z.object({
  area: PaintedAreaSchema,
  origin: LngLatSchema,
  destination: LngLatSchema,
  params: PathParamsSchema.default(PathParamsSchema.parse({})),
});

/** Dots mode (M0 experiment). */
export const NodeParamsSchema = z.object({
  /** Each leg's search area: its envelope grown by this many metres. */
  marginM: z.number().min(50).max(5000).default(300),
  /** A leg longer than this x the straight line between its dots is flagged as a detour. */
  detourRatio: z.number().min(1).max(10).default(1.4),
});
export type NodeParams = z.infer<typeof NodeParamsSchema>;

export const NodeRouteRequestSchema = z.object({
  origin: LngLatSchema,
  nodes: z.array(LngLatSchema).max(300).default([]),
  /** Optional: the route draws from A through the dots before B is placed. */
  destination: LngLatSchema.nullable().default(null),
  params: NodeParamsSchema.default(NodeParamsSchema.parse({})),
});
