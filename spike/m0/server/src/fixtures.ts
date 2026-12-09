/** Loads the fixture/reference JSON files the paint page exports (spike/m0/fixtures). */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { LineStringGeom } from './geo.ts';
import type { LngLat, NodeParams, PaintedArea, PathParams } from './schemas.ts';

export const FIXTURE_DIR = fileURLToPath(new URL('../../fixtures/', import.meta.url));

export type Fixture = {
  kind: 'm0-fixture';
  routeId: string;
  name: string;
  expect: 'ok' | 'gap';
  area: PaintedArea;
  origin: LngLat;
  destination: LngLat;
  params: PathParams;
  effort?: Effort;
  file: string;
};

/** Input effort recorded by the paint page (Brush vs Dots comparison). */
export type Effort = { elapsedMs: number; inputs: number; undos: number; edits: number };

/** Dots mode (M0 experiment): always expected to match the reference. */
export type DotsFixture = {
  kind: 'm0-dots-fixture';
  routeId: string;
  name: string;
  origin: LngLat | null;
  destination: LngLat | null;
  nodes: LngLat[];
  params: NodeParams;
  effort: Effort;
  file: string;
};

export type Reference = {
  kind: 'm0-reference';
  routeId: string;
  name: string;
  geometry: LineStringGeom;
};

function readAll<T>(suffix: string): T[] {
  return readdirSync(FIXTURE_DIR)
    .filter((f) => f.endsWith(suffix))
    .sort()
    .map((f) => ({ ...(JSON.parse(readFileSync(FIXTURE_DIR + f, 'utf8')) as T), file: f }));
}

export function loadFixtures(): { fixtures: Fixture[]; dots: DotsFixture[]; references: Map<string, Reference> } {
  const fixtures = readAll<Fixture>('.fixture.json');
  const dots = readAll<DotsFixture>('.dots.json');
  const references = new Map(readAll<Reference>('.reference.json').map((r) => [r.routeId, r]));
  return { fixtures, dots, references };
}
