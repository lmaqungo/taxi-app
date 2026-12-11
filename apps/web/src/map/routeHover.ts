// Pure helpers for hovering and tapping routes on the map (spec §6). Unit-tested.

export interface ScreenPoint {
  x: number;
  y: number;
}

/** The point on segment a–b nearest p, and its squared distance. */
function nearestOnSegment(a: ScreenPoint, b: ScreenPoint, p: ScreenPoint): { at: ScreenPoint; d2: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  const at = { x: a.x + t * dx, y: a.y + t * dy };
  return { at, d2: (at.x - p.x) ** 2 + (at.y - p.y) ** 2 };
}

/**
 * The point nearest `p` on any of `lines` (each a polyline in screen pixels), or null
 * when there is no line. The hover tag is anchored there, on the route.
 */
export function nearestPointOnLines(lines: ScreenPoint[][], p: ScreenPoint): ScreenPoint | null {
  let best: { at: ScreenPoint; d2: number } | null = null;
  for (const line of lines) {
    if (line.length === 1) {
      const d2 = (line[0].x - p.x) ** 2 + (line[0].y - p.y) ** 2;
      if (!best || d2 < best.d2) best = { at: line[0], d2 };
    }
    for (let i = 1; i < line.length; i++) {
      const hit = nearestOnSegment(line[i - 1], line[i], p);
      if (!best || hit.d2 < best.d2) best = hit;
    }
  }
  return best?.at ?? null;
}

export interface RouteRef {
  routeId: string;
  name: string;
}

/**
 * The distinct routes among rendered features, in order of first appearance. A route can
 * come back as several features (one per tile it crosses).
 */
export function distinctRoutes(features: { properties: Record<string, unknown> }[]): RouteRef[] {
  const seen = new Map<string, RouteRef>();
  for (const f of features) {
    const { routeId, name } = f.properties;
    if (typeof routeId === 'string' && !seen.has(routeId)) {
      seen.set(routeId, { routeId, name: typeof name === 'string' ? name : 'Route' });
    }
  }
  return [...seen.values()];
}

/** Most route names on one hover tag; the rest are counted. */
export const TAG_MAX_NAMES = 3;

/** The lines of the hover tag: up to TAG_MAX_NAMES names, then "+N more". */
export function tagLines(names: string[]): string[] {
  if (names.length <= TAG_MAX_NAMES) return names;
  return [...names.slice(0, TAG_MAX_NAMES), `+${names.length - TAG_MAX_NAMES} more`];
}
