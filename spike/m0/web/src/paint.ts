/** Strokes -> buffered polygons (metres) -> one painted area (spec §7.2). */
import { buffer } from '@turf/buffer';
import { featureCollection, lineString, point } from '@turf/helpers';
import { union } from '@turf/union';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { metresPerPixel } from './brush';

export type LngLat = [number, number];
export type Area = Polygon | MultiPolygon;

export type Stroke = {
  /** Smoothed stroke in [lng, lat]. */
  coordinates: LngLat[];
  widthPx: number;
  zoom: number;
};

/** Buffer radius in metres for a stroke: half its screen width at the zoom it was drawn. */
export function strokeRadiusM(stroke: Stroke): number {
  const lat = stroke.coordinates[0]?.[1] ?? 0;
  return (stroke.widthPx / 2) * metresPerPixel(lat, stroke.zoom);
}

export function strokeToPolygon(stroke: Stroke): Feature<Area> | null {
  if (stroke.coordinates.length === 0) return null;
  const geom = stroke.coordinates.length === 1 ? point(stroke.coordinates[0]) : lineString(stroke.coordinates);
  const out = buffer(geom, strokeRadiusM(stroke), { units: 'meters', steps: 8 });
  return (out as Feature<Area> | undefined) ?? null;
}

/** Merges stroke polygons into a single painted area, or null when nothing is painted. */
export function unionPolygons(polys: Feature<Area>[]): Area | null {
  if (polys.length === 0) return null;
  if (polys.length === 1) return polys[0].geometry;
  return union(featureCollection(polys))?.geometry ?? null;
}

export function paintedArea(strokes: Stroke[]): Area | null {
  return unionPolygons(strokes.map(strokeToPolygon).filter((p): p is Feature<Area> => p !== null));
}

/**
 * Painted area with memory: keeps the area after each stroke, so adding a stroke
 * unions one polygon into the previous area instead of re-unioning every stroke,
 * and undo is free. Strokes are compared by identity (state arrays are append/slice only).
 */
export function createAreaCache(): (strokes: Stroke[]) => Area | null {
  let seen: Stroke[] = [];
  let areas: (Area | null)[] = [];
  return (strokes) => {
    let k = 0;
    while (k < seen.length && k < strokes.length && seen[k] === strokes[k]) k++;
    seen = seen.slice(0, k);
    areas = areas.slice(0, k);
    for (let i = k; i < strokes.length; i++) {
      const prev = i > 0 ? areas[i - 1] : null;
      const parts: Feature<Area>[] = [];
      if (prev) parts.push({ type: 'Feature', properties: {}, geometry: prev });
      const poly = strokeToPolygon(strokes[i]);
      if (poly) parts.push(poly);
      areas.push(unionPolygons(parts));
      seen.push(strokes[i]);
    }
    return strokes.length ? areas[strokes.length - 1] : null;
  };
}
