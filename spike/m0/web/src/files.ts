/** Fixture / reference file formats shared with server/bench (kept as plain JSON). */
import type { Line, NodeParams, Params } from './api';
import type { Area, LngLat, Stroke } from './paint';

export type Fixture = {
  kind: 'm0-fixture';
  routeId: string;
  name: string;
  createdAt: string;
  /** "careless" paintings should match the reference; "gap" paintings must be rejected. */
  expect: 'ok' | 'gap';
  strokes: Stroke[];
  area: Area;
  origin: LngLat;
  destination: LngLat;
  params: Params;
  effort?: Effort;
};

/** Input effort, for comparing Brush with Dots. Timer runs from the first stroke/dot to export. */
export type Effort = { elapsedMs: number; inputs: number; undos: number; edits: number };

/** Dots mode (M0 experiment). Always expected to match the reference. */
export type DotsFixture = {
  kind: 'm0-dots-fixture';
  routeId: string;
  name: string;
  createdAt: string;
  origin: LngLat | null;
  destination: LngLat | null;
  nodes: LngLat[];
  params: NodeParams;
  effort: Effort;
};

export type Reference = {
  kind: 'm0-reference';
  routeId: string;
  name: string;
  createdAt: string;
  origin: LngLat;
  destination: LngLat;
  geometry: Line;
};

export function download(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}
