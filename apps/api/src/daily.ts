const DAY_MS = 24 * 60 * 60 * 1000;

/** The start of the rolling 24 hours that the daily limits count over (spec §9). */
export const dayAgo = (): Date => new Date(Date.now() - DAY_MS);
