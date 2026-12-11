// Which box to fetch routes and ranks for (spec §6: bounding-box query). Pure, so it is unit-tested.
import { COVERAGE_BBOX, COVERAGE_MARGIN_DEG, MAX_BBOX_SPAN_DEG, type Bbox, type LngLat } from '@taxi/shared';

/** Padding added on each side of the viewport, as a share of its width/height. */
export const FETCH_PAD = 0.5;

/** The fetched box snaps outwards to this grid so query keys repeat. */
export const FETCH_GRID_DEG = 0.05;

const round = (x: number) => Number(x.toFixed(6)); // drops float noise such as 27.900000000000002

/** Pads one axis by FETCH_PAD each side, never past `max` in total, centred on the view. */
function padAxis(lo: number, hi: number, max: number): [number, number] {
  const span = hi - lo;
  const total = Math.min(span * (1 + 2 * FETCH_PAD), max);
  const mid = (lo + hi) / 2;
  return [mid - total / 2, mid + total / 2];
}

/**
 * The box to fetch for a viewport: padded, so small pans need no request, and snapped
 * to the grid. It stays within the world and within the API's MAX_BBOX_SPAN_DEG cap.
 */
export function fetchBbox(view: Bbox): Bbox {
  // Leave one grid cell of room so snapping outwards cannot push a side over the cap.
  const max = MAX_BBOX_SPAN_DEG - 2 * FETCH_GRID_DEG;
  const [w, e] = padAxis(view[0], view[2], max);
  const [s, n] = padAxis(view[1], view[3], max);
  const g = FETCH_GRID_DEG;
  return [
    round(Math.max(-180, Math.floor(w / g) * g)),
    round(Math.max(-90, Math.floor(s / g) * g)),
    round(Math.min(180, Math.ceil(e / g) * g)),
    round(Math.min(90, Math.ceil(n / g) * g)),
  ];
}

/** True when `inner` lies entirely inside `outer`. */
export function contains(outer: Bbox, inner: Bbox): boolean {
  return outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
}

/** The map's `maxBounds`: the covered region plus a margin (spec §6), as [south-west, north-east]. */
export function coverageMaxBounds(): [LngLat, LngLat] {
  const [w, s, e, n] = COVERAGE_BBOX;
  const m = COVERAGE_MARGIN_DEG;
  return [
    [round(w - m), round(s - m)],
    [round(e + m), round(n + m)],
  ];
}

/** A new fetch is needed only when the viewport leaves the last fetched box. */
export function needsFetch(view: Bbox, lastFetched: Bbox | null): boolean {
  return lastFetched === null || !contains(lastFetched, view);
}
