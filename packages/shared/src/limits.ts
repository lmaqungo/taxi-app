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

/** Public display names (spec §9 [S]). */
export const DISPLAY_NAME_MIN = 3;
export const DISPLAY_NAME_MAX = 30;

/** Password length bounds (Better Auth's defaults). */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Per-IP auth rate limits (spec §9 [S]): sign-in and sign-up attempts, and all other auth requests. */
export const AUTH_ATTEMPTS_PER_MINUTE = 5;
export const AUTH_REQUESTS_PER_MINUTE = 60;
