// Limits from spec §5 and §7. The database enforces the fare range too
// (CHECK submission_fare_range); keep the two in step.

/** Fare sanity cap: R500, in integer cents (rule 13). */
export const FARE_MAX_CENTS = 50_000;

/** Most dots one route may have (§7.2). */
export const MAX_DOTS = 300;

/** Routes are hidden below this zoom so the map stays readable (§6 [S]). */
export const ROUTES_MIN_ZOOM = 11;

/** Rank markers appear from this zoom (§6 [S]). */
export const RANKS_MIN_ZOOM = 13;

/**
 * Largest side of a viewport query, in degrees. A padded z11 viewport on a wide
 * screen is under 4°; the cap stops whole-country requests.
 */
export const MAX_BBOX_SPAN_DEG = 4;
