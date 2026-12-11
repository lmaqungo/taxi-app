import type { LngLat } from './geo.ts';
import type { Bbox } from './viewport.ts';

/**
 * The covered region (spec §1, §10): Gauteng [S]. Keep in step with the default BBOX of
 * the road import (db/import/import-roads.sh). Widen both to cover more.
 */
export const COVERAGE_BBOX: Bbox = [27.1, -26.97, 29.15, -25.06];

/** The map may pan this far past the covered region (spec §6 [S]). */
export const COVERAGE_MARGIN_DEG = 0.1;

/** True when a position lies inside the covered region (spec §7.3.8). The api enforces it on every write. */
export function isCovered([lng, lat]: LngLat): boolean {
  const [w, s, e, n] = COVERAGE_BBOX;
  return lng >= w && lng <= e && lat >= s && lat <= n;
}
