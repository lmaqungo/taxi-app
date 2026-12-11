// Drawing and saving routes (spec §7.1–7.4): live legs, the new-route and route-update body,
// and the detail drawer (§6).
import { z } from 'zod';
import { LngLatSchema } from './geo.ts';
import { RouteStatusSchema, VoteValueSchema } from './votes.ts';
import { ENDPOINT_LABEL_MAX, FARE_MAX_CENTS, MAX_DOTS, NICKNAME_MAX, OPERATING_NOTE_MAX } from './limits.ts';

// Responses use [lng, lat] without the South Africa bounds: they are produced by the server.
const Position = z.tuple([z.number(), z.number()]);

const LineStringSchema = z.object({
  type: z.literal('LineString'),
  coordinates: z.array(Position).min(2),
});

/**
 * Short free text (§4 [S]): trimmed, inner whitespace collapsed to single spaces,
 * 1 to `max` characters, no control characters.
 */
export function shortText(max: number, what: string) {
  return z
    .string()
    .transform((s) => s.trim().replace(/\s+/gu, ' '))
    .pipe(
      z
        .string()
        .min(1, `${what} can't be empty`)
        .max(max, `${what} must be at most ${max} characters`)
        .regex(/^\P{Cc}+$/u, `${what} may not contain control characters`),
    );
}

// ---- Live legs (§7.1.6, §7.3.7) ------------------------------------------------------------

/**
 * Body of POST /api/legs. Each run is a stretch of consecutive route points; every pair of
 * neighbours in a run is one leg. The client sends only the legs it hasn't got yet, so one
 * dot change usually sends one run of two or three points.
 */
export const LegsRequestSchema = z.object({
  runs: z
    .array(z.array(LngLatSchema).min(2))
    .min(1)
    .refine((runs) => runs.reduce((n, r) => n + r.length - 1, 0) <= MAX_DOTS - 1, `at most ${MAX_DOTS - 1} legs`),
});
export type LegsRequest = z.infer<typeof LegsRequestSchema>;

export const LegStatusSchema = z.enum(['ok', 'detour', 'no_path']);
export type LegStatus = z.infer<typeof LegStatusSchema>;

/**
 * The street path between two neighbouring route points (§7.3). `from` and `to` are the
 * points snapped onto their streets; `fromStreet` and `toStreet` name the nearest named
 * street (for the default roadside label, §4). Two points that snap to the same spot give
 * an empty leg: status ok, length 0, no geometry. A no-path leg has no geometry either.
 */
export const LegSchema = z.object({
  from: Position,
  to: Position,
  fromStreet: z.string().nullable(),
  toStreet: z.string().nullable(),
  status: LegStatusSchema,
  lengthM: z.number().nonnegative(),
  straightM: z.number().nonnegative(),
  geometry: LineStringSchema.nullable(),
});
export type Leg = z.infer<typeof LegSchema>;

/** POST /api/legs: the legs of each run, in order. */
export const LegsResponseSchema = z.object({ runs: z.array(z.array(LegSchema)) });
export type LegsResponse = z.infer<typeof LegsResponseSchema>;

// ---- Saving a new route (§7.1.8–9) -----------------------------------------------------------

/**
 * A route point as the client sends it. `rankId` is set when the dot was placed by tapping
 * a rank's marker: the server then uses the rank's own location, and a first or last dot
 * makes that end the rank (rule 1).
 */
export const RoutePointSchema = z.object({ at: LngLatSchema, rankId: z.uuid().optional() });
export type RoutePoint = z.infer<typeof RoutePointSchema>;

/** A local time of day, "HH:MM" (SAST). */
export const TimeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time "HH:MM"');

export const EndpointLabelSchema = shortText(ENDPOINT_LABEL_MAX, 'Label');
export const NicknameSchema = shortText(NICKNAME_MAX, 'Nickname');
export const OperatingNoteSchema = shortText(OPERATING_NOTE_MAX, 'Note');
export const FareCentsSchema = z.number().int().positive().max(FARE_MAX_CENTS);

/**
 * Body of POST /api/routes (§7.1.9) and of POST /api/routes/:routeId/updates (§7.4). The client sends only the points; the server computes
 * the street path (rule 10). Every detail is optional. Operating times are not clamped:
 * end before start means overnight (rule 12). A label is only for a roadside end.
 */
export const CreateRouteSchema = z
  .object({
    points: z.array(RoutePointSchema).min(2).max(MAX_DOTS),
    originLabel: EndpointLabelSchema.optional(),
    destinationLabel: EndpointLabelSchema.optional(),
    nickname: NicknameSchema.optional(),
    operatingStart: TimeOfDaySchema.optional(),
    operatingEnd: TimeOfDaySchema.optional(),
    operatingNote: OperatingNoteSchema.optional(),
    fareCents: FareCentsSchema.optional(),
  })
  .superRefine((r, ctx) => {
    if (r.originLabel !== undefined && r.points[0]?.rankId) {
      ctx.addIssue({ code: 'custom', path: ['originLabel'], message: 'a rank end has no label' });
    }
    if (r.destinationLabel !== undefined && r.points.at(-1)?.rankId) {
      ctx.addIssue({ code: 'custom', path: ['destinationLabel'], message: 'a rank end has no label' });
    }
  });
export type CreateRoute = z.input<typeof CreateRouteSchema>;

/** 201 body of POST /api/routes. */
export const CreatedRouteSchema = z.object({ routeId: z.uuid(), submissionId: z.uuid() });
export type CreatedRoute = z.infer<typeof CreatedRouteSchema>;

/**
 * The default name of a roadside end (§4 [S]): "{street} roadside pickup" for an origin,
 * "… drop-off" for a destination, from the nearest named street.
 */
export function roadsideLabel(street: string | null, end: 'origin' | 'destination'): string {
  const kind = end === 'origin' ? 'pickup' : 'drop-off';
  return street ? `${street} roadside ${kind}` : `Roadside ${kind}`;
}

// ---- Route names and the detail drawer (§4, §6) ----------------------------------------------

/** What an end of a route is called, as stored: a rank's name, or a roadside label or street. */
export interface EndpointParts {
  rankName: string | null;
  label: string | null;
  street: string | null;
}

/**
 * The display name of a route end (§4): a rank end uses the rank's name; a roadside end
 * uses its label, or by default "{nearest street} roadside pickup/drop-off".
 */
export function endpointName(parts: EndpointParts, end: 'origin' | 'destination'): string {
  return parts.rankName ?? parts.label ?? roadsideLabel(parts.street, end);
}

/** A route's display name (§4): "{origin} → {destination}". */
export function routeName(origin: EndpointParts, destination: EndpointParts): string {
  return `${endpointName(origin, 'origin')} → ${endpointName(destination, 'destination')}`;
}

/** Path parameter of /api/routes/:routeId. */
export const RouteParamsSchema = z.object({ routeId: z.uuid() });

/** A timestamp as the api returns it (ISO 8601). */
export const TimestampSchema = z.iso.datetime({ offset: true });

const EndpointSchema = z.object({ name: z.string(), rankId: z.uuid().nullable() });

/**
 * One version of a route as the drawer shows it (§6). Times are "HH:MM" SAST and may be
 * missing; end before start means overnight (rule 12). A fare always comes with the date it
 * was reported (rule 14). `bbox` frames the path. The author is a public display name only.
 */
export const SubmissionViewSchema = z.object({
  submissionId: z.uuid(),
  state: z.enum(['current', 'pending', 'history']),
  authorName: z.string(),
  createdAt: TimestampSchema,
  name: z.string(),
  origin: EndpointSchema,
  destination: EndpointSchema,
  nickname: z.string().nullable(),
  operatingStart: TimeOfDaySchema.nullable(),
  operatingEnd: TimeOfDaySchema.nullable(),
  operatingNote: z.string().nullable(),
  fareCents: z.number().int().positive().nullable(),
  fareReportedAt: TimestampSchema.nullable(),
  geometry: LineStringSchema,
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
});
export type SubmissionView = z.infer<typeof SubmissionViewSchema>;

/**
 * A version that can be voted on: the current submission or a pending update. `net` counts
 * all its votes; `roundScore` only those cast or changed in the open round (rule 7), null
 * with no round. `myVote` and `mine` describe the signed-in caller (null and false when
 * signed out); a user can't vote on their own submission (rule 16).
 */
export const SubmissionDetailSchema = SubmissionViewSchema.extend({
  net: z.number().int(),
  roundScore: z.number().int().nullable(),
  myVote: VoteValueSchema.nullable(),
  mine: z.boolean(),
});
export type SubmissionDetail = z.infer<typeof SubmissionDetailSchema>;

/** A former current version, listed in the version history (§6): read-only (rule 8). */
export const HistoryEntrySchema = z.object({
  submissionId: z.uuid(),
  authorName: z.string(),
  createdAt: TimestampSchema,
  replacedAt: TimestampSchema,
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

/**
 * GET /api/routes/:routeId: the detail drawer (§6). `name` and `updatedAt` are those of the
 * current version; `updatedAt` is when it became current (§8). While a review round is open,
 * `round` says when it opened and closes, and `pending` lists the updates in it (rule 7).
 * `history` is newest first.
 */
export const RouteDetailSchema = z.object({
  routeId: z.uuid(),
  name: z.string(),
  status: RouteStatusSchema,
  updatedAt: TimestampSchema,
  round: z.object({ startedAt: TimestampSchema, endsAt: TimestampSchema }).nullable(),
  current: SubmissionDetailSchema,
  pending: z.array(SubmissionDetailSchema),
  history: z.array(HistoryEntrySchema),
});
export type RouteDetail = z.infer<typeof RouteDetailSchema>;

/** GET /api/submissions/:submissionId: one version, to preview from the version history (§6). */
export const SubmissionResponseSchema = SubmissionViewSchema.extend({ routeId: z.uuid() });
export type SubmissionResponse = z.infer<typeof SubmissionResponseSchema>;

/** 201 body of POST /api/routes/:routeId/updates: the pending update, and when its round closes. */
export const CreatedUpdateSchema = z.object({ routeId: z.uuid(), submissionId: z.uuid(), roundEndsAt: TimestampSchema });
export type CreatedUpdate = z.infer<typeof CreatedUpdateSchema>;
