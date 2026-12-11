// How the detail drawer (spec §6) writes hours, fares and dates. Pure, so it is unit-tested.

/** South Africa's time zone: route times and dates are shown in SAST. */
const SA_TIME_ZONE = 'Africa/Johannesburg';

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: SA_TIME_ZONE });

/** "Mar 2026", in SAST. */
export function formatMonth(iso: string): string {
  return MONTH.format(new Date(iso));
}

/** Integer cents as rand: "R18", "R18.50". */
export function formatRand(cents: number): string {
  const rand = Math.floor(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? `R${rand}` : `R${rand}.${String(rest).padStart(2, '0')}`;
}

/** A fare always with its date (rule 14): "R18 · reported Mar 2026". */
export function formatFare(cents: number | null, reportedAt: string | null): string {
  if (cents === null) return 'Fare unknown';
  return reportedAt ? `${formatRand(cents)} · reported ${formatMonth(reportedAt)}` : formatRand(cents);
}

/**
 * Operating hours (§8 [S]): "05:30–19:00"; end before start runs overnight (rule 12, not
 * clamped); start equal to end runs all day. One time alone is shown as it is.
 */
export function formatHours(start: string | null, end: string | null): string {
  if (start === null && end === null) return 'Hours unknown';
  if (start === null) return `Until ${end}`;
  if (end === null) return `From ${start}`;
  if (start === end) return 'All day';
  return end < start ? `${start}–${end} · overnight` : `${start}–${end}`;
}
