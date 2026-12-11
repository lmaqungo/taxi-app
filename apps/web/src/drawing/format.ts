/** A short distance for people: "35 m", rounded to whole metres (5 m steps from 100 m). */
export function formatDistance(metres: number): string {
  const rounded = metres < 100 ? Math.round(metres) : Math.round(metres / 5) * 5;
  return `${rounded} m`;
}
