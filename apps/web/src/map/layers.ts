// Map sources and layers for routes and ranks (spec §6, §11). Uber style: a flag-blue line
// on a darker casing, styled by status: confirmed is solid and thick, contested is dashed,
// new is thin and translucent. A hovered route gets a white outline; the selected route is
// drawn in gold on top while the others dim.
import type { FeatureCollection } from 'geojson';
import type { ExpressionSpecification, FilterSpecification, Map as MlMap } from 'maplibre-gl';
import { RANKS_MIN_ZOOM, ROUTES_MIN_ZOOM } from '@taxi/shared';
import { COLORS } from '../theme.ts';

export const ROUTES_SOURCE = 'routes';
export const RANKS_SOURCE = 'ranks';
/** An invisible wide line along each route: what a tap or hover hits (§6). */
export const ROUTES_HIT_LAYER = 'routes-hit';
/** The base route layers, dimmed while a route is selected. */
export const ROUTE_BASE_LAYERS = ['routes-casing', 'routes-line', 'routes-line-contested'] as const;
/** Layers that draw the hovered routes; filtered to their ids. */
export const ROUTE_HOVER_LAYERS = ['routes-hover-edge', 'routes-hover-outline', 'routes-hover-line'] as const;
/** The selected route, from its detail (so it shows at any zoom, and whatever the filters). */
export const SELECTED_SOURCE = 'route-selected';
/** An invisible circle around each rank marker: a tap target larger than the marker (§7.6). */
export const RANKS_HIT_LAYER = 'ranks-hit';
/** The legs of the route being drawn (§7.1.6), and the straight dashed lines of no-path legs. */
export const LEGS_SOURCE = 'draft-legs';
export const NO_PATH_SOURCE = 'draft-no-path';
/** Layers a tap on a leg is tested against (to insert a dot, §7.2). Features carry `leg`, the leg's index. */
export const LEG_LAYERS = ['draft-legs-line', 'draft-legs-no-path'];

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

/** A filter that matches no feature. */
const NONE: FilterSpecification = ['==', ['get', 'routeId'], ''];

/** A filter for the routes with these ids. */
export function routeIdFilter(routeIds: string[]): FilterSpecification {
  return routeIds.length === 0 ? NONE : ['in', ['get', 'routeId'], ['literal', routeIds]];
}

/** Opacity of the other routes while one is selected. */
export const DIMMED_OPACITY = 0.3;

/** Opacity of a new route's line (§11 [S]: thin and translucent). */
export const NEW_OPACITY = 0.55;

/** A value per route status (§5). */
const byStatus = (confirmed: number, contested: number, fresh: number): ExpressionSpecification => [
  'match',
  ['get', 'status'],
  'confirmed',
  confirmed,
  'contested',
  contested,
  fresh,
];

const STATUS_OPACITY = byStatus(1, 1, NEW_OPACITY);

/**
 * Opacity of the base route layers: by status (new routes are translucent), and while a
 * route is selected the others dim, so it stands out (§6).
 */
export function routeOpacity(selectedRouteId: string | null): ExpressionSpecification {
  return selectedRouteId === null
    ? STATUS_OPACITY
    : ['*', STATUS_OPACITY, ['case', ['==', ['get', 'routeId'], selectedRouteId], 1, DIMMED_OPACITY]];
}

const byZoom = (...stops: number[]): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], ...stops];

/** Line widths by zoom and status: [confirmed, contested, new] at the lowest and highest zoom. */
const statusWidth = (low: [number, number, number], high: [number, number, number]): ExpressionSpecification => [
  'interpolate',
  ['linear'],
  ['zoom'],
  ROUTES_MIN_ZOOM,
  byStatus(...low),
  16,
  byStatus(...high),
];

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
      paint: {
        'line-color': COLORS.flagBlack,
        'line-width': statusWidth([5, 4, 3], [12, 10, 6]),
        'line-opacity': routeOpacity(null),
      },
    },
    firstLabel,
  );
  // Confirmed and new routes: solid. Contested routes get their own dashed layer, so the
  // dash pattern doesn't depend on data-driven line-dasharray.
  map.addLayer(
    {
      id: 'routes-line',
      type: 'line',
      source: ROUTES_SOURCE,
      minzoom: ROUTES_MIN_ZOOM,
      layout: round,
      filter: ['!=', ['get', 'status'], 'contested'],
      paint: {
        'line-color': COLORS.routeBlue,
        'line-width': statusWidth([3, 2.5, 1.5], [7, 6, 3]),
        'line-opacity': routeOpacity(null),
      },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: 'routes-line-contested',
      type: 'line',
      source: ROUTES_SOURCE,
      minzoom: ROUTES_MIN_ZOOM,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      filter: ['==', ['get', 'status'], 'contested'],
      paint: {
        'line-color': COLORS.routeBlue,
        'line-width': byZoom(ROUTES_MIN_ZOOM, 2.5, 16, 6),
        'line-dasharray': [2, 1.2],
        'line-opacity': routeOpacity(null),
      },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: ROUTES_HIT_LAYER,
      type: 'line',
      source: ROUTES_SOURCE,
      minzoom: ROUTES_MIN_ZOOM,
      layout: round,
      // About 20 px across: easy to hit with a finger or the mouse. Transparent but still hit-tested.
      paint: { 'line-width': 20, 'line-opacity': 0 },
    },
    firstLabel,
  );
  // Hovered routes (mouse only): on top of the others, with a white outline. A thin black
  // edge outside the white keeps the outline visible on the light base map.
  map.addLayer(
    {
      id: 'routes-hover-edge',
      type: 'line',
      source: ROUTES_SOURCE,
      minzoom: ROUTES_MIN_ZOOM,
      layout: round,
      filter: NONE,
      paint: { 'line-color': COLORS.flagBlack, 'line-width': byZoom(ROUTES_MIN_ZOOM, 11, 16, 20) },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: 'routes-hover-outline',
      type: 'line',
      source: ROUTES_SOURCE,
      minzoom: ROUTES_MIN_ZOOM,
      layout: round,
      filter: NONE,
      paint: { 'line-color': COLORS.flagWhite, 'line-width': byZoom(ROUTES_MIN_ZOOM, 8, 16, 16) },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: 'routes-hover-line',
      type: 'line',
      source: ROUTES_SOURCE,
      minzoom: ROUTES_MIN_ZOOM,
      layout: round,
      filter: NONE,
      paint: { 'line-color': COLORS.routeBlue, 'line-width': byZoom(ROUTES_MIN_ZOOM, 3, 16, 8) },
    },
    firstLabel,
  );

  // The selected route: gold on a black casing, above every other route (§6, §11).
  map.addSource(SELECTED_SOURCE, { type: 'geojson', data: EMPTY });
  map.addLayer(
    {
      id: 'route-selected-casing',
      type: 'line',
      source: SELECTED_SOURCE,
      layout: round,
      paint: { 'line-color': COLORS.flagBlack, 'line-width': byZoom(ROUTES_MIN_ZOOM, 7, 16, 14) },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: 'route-selected-line',
      type: 'line',
      source: SELECTED_SOURCE,
      layout: round,
      paint: { 'line-color': COLORS.flagGold, 'line-width': byZoom(ROUTES_MIN_ZOOM, 4, 16, 9) },
    },
    firstLabel,
  );

  // The route being drawn sits on top of everything but the rank markers, which stay tappable.
  map.addSource(LEGS_SOURCE, { type: 'geojson', data: EMPTY });
  map.addSource(NO_PATH_SOURCE, { type: 'geojson', data: EMPTY });
  map.addLayer({
    id: 'draft-legs-casing',
    type: 'line',
    source: LEGS_SOURCE,
    layout: round,
    paint: { 'line-color': COLORS.flagBlack, 'line-width': byZoom(12, 6, 18, 12) },
  });
  map.addLayer({
    id: 'draft-legs-line',
    type: 'line',
    source: LEGS_SOURCE,
    layout: round,
    paint: {
      'line-color': ['match', ['get', 'status'], 'detour', COLORS.legDetour, COLORS.routeBlue],
      'line-width': byZoom(12, 3, 18, 8),
    },
  });
  map.addLayer({
    id: 'draft-legs-no-path',
    type: 'line',
    source: NO_PATH_SOURCE,
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: { 'line-color': COLORS.legNoPath, 'line-width': byZoom(12, 3, 18, 6), 'line-dasharray': [2, 1.5] },
  });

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
