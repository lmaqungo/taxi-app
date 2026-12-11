// Limits from spec §5 and §7. The database enforces the fare range too
// (CHECK submission_fare_range); keep the two in step.

/** Fare sanity cap: R500, in integer cents (rule 13). */
export const FARE_MAX_CENTS = 50_000;

/** Most dots one route may have, the first and last included (§7.2 [S]). */
export const MAX_DOTS = 300;

/** Each leg's road search covers the box around its two points grown by this much (§7.3.2 [S]). */
export const LEG_MARGIN_M = 300;

/** A leg is a detour when its road is longer than this × the straight line… (§7.3.3 [S]) */
export const DETOUR_RATIO = 1.4;

/** …and also this many metres longer: short legs bend a lot (§7.3.3 [S]). */
export const DETOUR_MIN_EXTRA_M = 100;

/** Longest route the server accepts (§7.3.6 [S]). */
export const MAX_ROUTE_M = 150_000;

/** A route's origin and destination are at least this far apart (rule 1 [S]). */
export const ENDPOINTS_MIN_APART_M = 50;

/** Delay after a dot change before its legs are requested (§7.1.6 [S]). */
export const LEGS_DEBOUNCE_MS = 150;

/** New routes and route updates together, per user per 24 hours (§9 [S]). */
export const SUBMISSIONS_PER_DAY = 10;

/** Short free-text fields of a submission (§4 [S]). */
export const ENDPOINT_LABEL_MAX = 60;
export const NICKNAME_MAX = 60;
export const OPERATING_NOTE_MAX = 200;

/** Adding dots and placing a rank need at least this zoom (§7.1.3 [S]). */
export const DRAW_MIN_ZOOM = 14;

/** A new rank within this distance of an existing one needs explicit confirmation (rule 4 [S]). */
export const RANK_DUPLICATE_RADIUS_M = 150;

/** Ranks one user may create in 24 hours (§9 [S]). */
export const RANKS_PER_DAY = 20;

/** Rank renames and deletes together, per user per 24 hours (§9 [S]). */
export const RANK_CHANGES_PER_DAY = 5;

/** Rank name length (§4 [S]). */
export const RANK_NAME_MIN = 3;
export const RANK_NAME_MAX = 60;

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

/** Search (§8 [S]): queries from this many characters, at most this long. */
export const SEARCH_MIN_CHARS = 2;
export const SEARCH_MAX_CHARS = 100;

/** Most results per group in search: places, ranks, routes (§8 [S]). */
export const SEARCH_LIMIT = 5;

/** Delay after typing stops before searching (§8 [S]). */
export const SEARCH_DEBOUNCE_MS = 250;

/** Status (§5 [S]): a route whose current submission has at least this net score is confirmed, else new. */
export const CONFIRMED_MIN_NET = 3;

/** Status (§5 [S]): contested when the top two round scores are both at least this… */
export const CONTESTED_MIN_ROUND_SCORE = 3;

/** …and at most this far apart. */
export const CONTESTED_MAX_GAP = 2;

/** A review round closes this many days after the first pending update opened it (rule 7 [S]). */
export const REVIEW_ROUND_DAYS = 14;

/** Votes cast or changed per user per 24 hours (§9 [S]). */
export const VOTES_PER_DAY = 200;

/** How often the api closes due review rounds (§7.4.7 [S]). Reads close a due round too. */
export const ROUND_JOB_INTERVAL_MS = 60_000;

/** The "updated in the last …" filter choices, in days (§8). */
export const UPDATED_WITHIN_DAYS = [30, 90] as const;
export type UpdatedWithinDays = (typeof UPDATED_WITHIN_DAYS)[number];
