// Map sources and layers for routes and ranks (spec §6, §11). Uber style: a thick
// flag-blue line on a darker casing. Status line styles arrive in M7.
import type { FeatureCollection } from 'geojson';
import type { ExpressionSpecification, Map as MlMap } from 'maplibre-gl';
import { RANKS_MIN_ZOOM, ROUTES_MIN_ZOOM } from '@taxi/shared';
import { COLORS } from '../theme.ts';

export const ROUTES_SOURCE = 'routes';
export const RANKS_SOURCE = 'ranks';
/** An invisible circle around each rank marker: a tap target larger than the marker (§7.6). */
export const RANKS_HIT_LAYER = 'ranks-hit';

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

const byZoom = (...stops: number[]): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], ...stops];

/**
 * A regular (upright) font from the base style, so rank names match the map. The first
 * label layers are often italic water names, so prefer a font stack that has "Regular".
 */
function labelFont(map: MlMap): string[] {
  const stacks = map
    .getStyle()
    .layers.filter((l) => l.type === 'symbol')
    .map((l) => map.getLayoutProperty(l.id, 'text-font') as unknown)
    .filter((f): f is string[] => Array.isArray(f) && f.every((x) => typeof x === 'string'));
  return stacks.find((s) => s.some((f) => f.includes('Regular'))) ?? stacks[0] ?? ['Noto Sans Regular'];
}

/** Adds the route and rank sources and layers. Call once the style has loaded. */
export function addMapLayers(map: MlMap): void {
  // Routes sit above the roads but below the base map's labels, so street names stay readable.
  const firstLabel = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;

  map.addSource(ROUTES_SOURCE, { type: 'geojson', data: EMPTY });
  map.addLayer(
    {
      id: 'routes-casing',
      type: 'line',
      source: ROUTES_SOURCE,
      minzoom: ROUTES_MIN_ZOOM,
      layout: round,
      paint: { 'line-color': COLORS.flagBlack, 'line-width': byZoom(ROUTES_MIN_ZOOM, 4, 16, 10) },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: 'routes-line',
      type: 'line',
      source: ROUTES_SOURCE,
      minzoom: ROUTES_MIN_ZOOM,
      layout: round,
      paint: { 'line-color': COLORS.routeBlue, 'line-width': byZoom(ROUTES_MIN_ZOOM, 2, 16, 6) },
    },
    firstLabel,
  );

  map.addSource(RANKS_SOURCE, { type: 'geojson', data: EMPTY });
  map.addLayer({
    id: 'ranks-marker',
    type: 'circle',
    source: RANKS_SOURCE,
    minzoom: RANKS_MIN_ZOOM,
    paint: {
      'circle-color': COLORS.flagWhite,
      'circle-radius': byZoom(RANKS_MIN_ZOOM, 5, 16, 8),
      'circle-stroke-color': COLORS.flagBlack,
      'circle-stroke-width': 2.5,
    },
  });
  map.addLayer({
    id: RANKS_HIT_LAYER,
    type: 'circle',
    source: RANKS_SOURCE,
    minzoom: RANKS_MIN_ZOOM,
    // About 44 px across: a comfortable tap target. Transparent but still hit-tested.
    paint: { 'circle-radius': 22, 'circle-opacity': 0 },
  });
  map.addLayer({
    id: 'ranks-label',
    type: 'symbol',
    source: RANKS_SOURCE,
    minzoom: RANKS_MIN_ZOOM,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': labelFont(map),
      'text-size': 13,
      'text-anchor': 'top',
      'text-offset': [0, 0.9],
    },
    paint: { 'text-color': COLORS.flagBlack, 'text-halo-color': COLORS.flagWhite, 'text-halo-width': 2 },
  });
}
