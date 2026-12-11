import { FARE_MAX_CENTS } from '@taxi/shared';

/** A short distance for people: "35 m", rounded to whole metres (5 m steps from 100 m). */
export function formatDistance(metres: number): string {
  const rounded = metres < 100 ? Math.round(metres) : Math.round(metres / 5) * 5;
  return `${rounded} m`;
}

/**
 * A fare typed in rand ("18", "R18", "18.50", "18,50") as integer cents, or null when it
 * isn't a fare the api accepts (rule 13: 0 < fare ≤ R500).
 */
export function parseRands(input: string): number | null {
  const m = /^\s*R?\s*(\d{1,3})(?:[.,](\d{1,2}))?\s*$/i.exec(input);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
  return cents > 0 && cents <= FARE_MAX_CENTS ? cents : null;
}
