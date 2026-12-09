/** Dots mode (M0 experiment): the ordered dots between A and B, as pure functions. */
import type { LngLat } from './paint';

export const DOTS_MIN_ZOOM = 14; // one level further out than the brush (z15): fewer pans on long routes
export const DOTS_DEBOUNCE_MS = 150; // a tap should feel instant

/** What the server routes through: [A?, ...dots, B?]. dotOffset = index of dots[0] in points. */
export function routePoints(origin: LngLat | null, dots: LngLat[], destination: LngLat | null) {
  const points = [...(origin ? [origin] : []), ...dots, ...(destination ? [destination] : [])];
  return { points, dotOffset: origin ? 1 : 0 };
}

export const appendDot = (dots: LngLat[], p: LngLat): LngLat[] => [...dots, p];

/** Insert into the leg that runs from route point `legFrom` to `legFrom + 1`. */
export function insertDot(dots: LngLat[], legFrom: number, dotOffset: number, p: LngLat): LngLat[] {
  const i = Math.min(Math.max(legFrom + 1 - dotOffset, 0), dots.length);
  return [...dots.slice(0, i), p, ...dots.slice(i)];
}

export const moveDot = (dots: LngLat[], i: number, p: LngLat): LngLat[] => dots.map((d, j) => (j === i ? p : d));

export const removeDot = (dots: LngLat[], i: number): LngLat[] => dots.filter((_, j) => j !== i);

/** Label of a route point for messages: A, 1, 2, ..., B. */
export function pointLabel(index: number, total: number, hasOrigin: boolean, hasDestination: boolean): string {
  if (hasOrigin && index === 0) return 'A';
  if (hasDestination && index === total - 1) return 'B';
  return String(index - (hasOrigin ? 1 : 0) + 1);
}
