import type { Area, LngLat } from './paint';

export type Params = {
  coverage: number;
  penalty: number;
  gapTolerance: number;
  marginM: number;
  mode: 'soft' | 'hard';
  search: 'bbox' | 'corridor';
  snap: 'vertex' | 'edge';
};

/** Spec §7.3 [S] starting values; tuned in M0. */
export const DEFAULT_PARAMS: Params = { coverage: 0.6, penalty: 20, gapTolerance: 0.15, marginM: 500, mode: 'soft', search: 'bbox', snap: 'edge' };

export type Line = { type: 'LineString'; coordinates: LngLat[] };

export type CoveredResponse = {
  timingMs: number;
  segments: { gid: number; name: string | null; coverage: number; geometry: Line }[];
};

export type PathResponse =
  | { status: 'empty'; timingMs: number }
  | { status: 'no_path'; timingMs: number; paintedEdges: number }
  | {
      status: 'ok' | 'gap' | 'too_long';
      timingMs: number;
      paintedEdges: number;
      lengthM: number;
      unpaintedM: number;
      unpaintedShare: number;
      geometry: Line;
      gaps: { lengthM: number; geometry: Line }[];
    };

async function post<T>(url: string, body: unknown, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`${url} -> ${res.status}: ${await res.text()}`);
  return (await res.json()) as T;
}

export const fetchCovered = (area: Area, coverage: number, signal: AbortSignal) =>
  post<CoveredResponse>('/api/covered', { area, coverage }, signal);

export const fetchPath = (area: Area, origin: LngLat, destination: LngLat, params: Params, signal: AbortSignal) =>
  post<PathResponse>('/api/path', { area, origin, destination, params }, signal);

// ---- Dots mode (M0 experiment) ----------------------------------------------------------------

export type NodeParams = { marginM: number; detourRatio: number };
export const DEFAULT_NODE_PARAMS: NodeParams = { marginM: 300, detourRatio: 1.4 };

export type NodeLeg = {
  from: number;
  to: number;
  status: 'ok' | 'detour' | 'no_path';
  lengthM: number;
  straightM: number;
  geometry: Line | null;
};

export type NodeRouteResponse = {
  status: 'empty' | 'ok' | 'no_path' | 'too_long';
  timingMs: number;
  snapped: LngLat[];
  legs: NodeLeg[];
  lengthM: number;
  geometry: Line | null;
};

/** Points in route order: [A?, ...dots, B?]. The first is sent as origin. */
export const fetchNodeRoute = (points: LngLat[], params: NodeParams, signal: AbortSignal) =>
  post<NodeRouteResponse>('/api/route-nodes', { origin: points[0], nodes: points.slice(1), destination: null, params }, signal);
