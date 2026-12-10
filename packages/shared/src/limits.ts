// Limits from spec §5 and §7. The database enforces the fare range too
// (CHECK submission_fare_range); keep the two in step.

/** Fare sanity cap: R500, in integer cents (rule 13). */
export const FARE_MAX_CENTS = 50_000;

/** Most dots one route may have (§7.2). */
export const MAX_DOTS = 300;
