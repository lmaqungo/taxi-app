/**
 * Brush maths (spec §7.2), pure functions on SCREEN-pixel points.
 * Pipeline: thin (min spacing) -> Ramer–Douglas–Peucker -> Chaikin smoothing.
 */
export type Pt = [number, number];

export const BRUSH_MIN_PX = 12;
export const BRUSH_MAX_PX = 40;
export const BRUSH_DEFAULT_PX = 20;
export const DRAW_MIN_ZOOM = 15;

export const THIN_SPACING_PX = 3;
export const RDP_EPSILON_PX = 1;
export const CHAIKIN_ITERATIONS = 2;

export function clampWidth(px: number): number {
  if (!Number.isFinite(px)) return BRUSH_DEFAULT_PX;
  return Math.min(BRUSH_MAX_PX, Math.max(BRUSH_MIN_PX, Math.round(px)));
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Drops points closer than `spacing` to the last kept point; always keeps the final point. */
export function thin(points: Pt[], spacing = THIN_SPACING_PX): Pt[] {
  if (points.length <= 2) return points.slice();
  const out: Pt[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    if (dist(points[i], out[out.length - 1]) >= spacing) out.push(points[i]);
  }
  const last = points[points.length - 1];
  if (dist(last, out[out.length - 1]) > 0) out.push(last);
  return out;
}

function perpDistance(p: Pt, a: Pt, b: Pt): number {
  const len = dist(a, b);
  if (len === 0) return dist(p, a);
  return Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len;
}

/** Ramer–Douglas–Peucker simplification (iterative, keeps endpoints). */
export function rdp(points: Pt[], epsilon = RDP_EPSILON_PX): Pt[] {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDistance(points[i], points[s], points[e]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx !== -1 && maxD > epsilon) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** Chaikin corner cutting; endpoints are preserved so strokes don't shrink. */
export function chaikin(points: Pt[], iterations = CHAIKIN_ITERATIONS): Pt[] {
  let pts = points;
  for (let it = 0; it < iterations && pts.length > 2; it++) {
    const out: Pt[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      out.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

export function smoothStroke(raw: Pt[]): Pt[] {
  return chaikin(rdp(thin(raw)));
}

/** Ground metres per CSS pixel in MapLibre (512 px tiles) at latitude/zoom. */
export function metresPerPixel(latDeg: number, zoom: number): number {
  return (40075016.686 * Math.cos((latDeg * Math.PI) / 180)) / (512 * 2 ** zoom);
}
