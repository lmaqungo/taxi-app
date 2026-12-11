import type { GeoJSON } from 'geojson';
import { Map as MlMap, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl';
// MapLibre locates its worker relative to its own module, which Vite's dep pre-bundling
// relocates, leaving the map blank. Let Vite bundle the worker and hand MapLibre the URL.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ROUTES_MIN_ZOOM,
  matchesFilters,
  panelFilterCount,
  type Bbox,
  type LngLat,
  type Rank,
  type RouteDetail,
  type RouteHit,
} from '@taxi/shared';
import { AccountButton } from '../account/AccountButton.tsx';
import type { Place } from '../api.ts';
import { Drawing } from '../drawing/Drawing.tsx';
import { FilterPanel } from '../filters/FilterPanel.tsx';
import { EMPTY_FILTERS, hidesNew, operatingCounts, setHideNew, toRouteFilters, type FilterState } from '../filters/filterState.ts';
import { RankDialog } from '../ranks/RankDialog.tsx';
import { useRankTaps } from '../ranks/useRankTaps.ts';
import { RouteDrawer, type Selection } from '../routes/RouteDrawer.tsx';
import { useRouteDetail } from '../routes/useRouteDetail.ts';
import { useViewedVersion } from '../routes/useViewedVersion.ts';
import { SearchBox } from '../search/SearchBox.tsx';
import { BUTTON } from '../ui/classes.ts';
import { RANKS_SOURCE, ROUTES_SOURCE, addMapLayers } from './layers.ts';
import type { RouteRef } from './routeHover.ts';
import { useMiddleDragPan } from './useMiddleDragPan.ts';
import { useRouteHover } from './useRouteHover.ts';
import { useRouteTaps } from './useRouteTaps.ts';
import { useSelectedRoute } from './useSelectedRoute.ts';
import { useViewportData } from './useViewportData.ts';
import { coverageMaxBounds, fetchBbox, needsFetch } from './viewport.ts';

setWorkerUrl(maplibreWorkerUrl);

/** Johannesburg at z11: the CBD and the seeded routes in the north-west are both in view. */
const START: { center: LngLat; zoom: number } = { center: [27.98, -26.12], zoom: 11 };

interface View {
  zoom: number;
  /** The box routes and ranks are fetched for; null until the map is first zoomed in enough. */
  box: Bbox | null;
}

function nextView(map: MlMap, prev: View): View {
  const b = map.getBounds();
  const view: Bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  const zoom = map.getZoom();
  const box = zoom >= ROUTES_MIN_ZOOM && needsFetch(view, prev.box) ? fetchBbox(view) : prev.box;
  return { zoom, box };
}

function setData(map: MlMap | null, source: string, data: GeoJSON | undefined) {
  if (map && data) void map.getSource<GeoJSONSource>(source)?.setData(data);
}

/** The current time, updated every minute (for "operating now", §8). */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Room around a framed route: clear of the search box on top and the drawer at the bottom. */
function framePadding(map: MlMap) {
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  const side = Math.min(40, w * 0.1);
  return { top: Math.min(140, h * 0.2), bottom: Math.min(h * 0.5, 300) + 16, left: side, right: side };
}

const BUBBLE = 'border-2 border-flag-black bg-flag-white px-3 py-1 text-sm font-bold text-flag-black';

/** The public map (spec §6): every Route's current submission, rank markers, and the drawing toolbar (§7). */
export function MapView({ apiKey }: { apiKey: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null); // set once the style has loaded
  const [view, setView] = useState<View>({ zoom: START.zoom, box: null });
  const { routes, ranks, error } = useViewportData(view.box, view.zoom);
  // A drawing tool takes map taps; with none active, a tap on a rank opens its dialog (§7.6).
  const [toolActive, setToolActive] = useState(false);
  const [openRankId, setOpenRankId] = useState<string | null>(null);
  // The toolbar being open sets the drawer aside, and route taps and hover with it (§6, §7).
  const [drawingOpen, setDrawingOpen] = useState(false);
  const [selection, setSelectionOnly] = useState<Selection | null>(null);
  /** The version of the selected route being looked at (null: the current one), previewed on the map (§6). */
  const [viewingId, setViewingId] = useState<string | null>(null);
  const setSelection = useCallback((next: Selection | null, viewing: string | null = null) => {
    setSelectionOnly(next);
    setViewingId(viewing);
  }, []);
  /** A route the user is suggesting an update to (§7.4): the toolbar is open for it. */
  const [suggestFor, setSuggestFor] = useState<RouteDetail | null>(null);
  /** A route to frame once its detail arrives (picked in search or the rank dialog); framed once. */
  const frameRouteId = useRef<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const now = useMinuteClock();

  useEffect(() => {
    if (!containerRef.current) return;
    const m = new MlMap({
      container: containerRef.current,
      style: `https://api.maptiler.com/maps/streets-v2/style.json?key=${encodeURIComponent(apiKey)}`,
      center: START.center,
      zoom: START.zoom,
      maxBounds: coverageMaxBounds(), // v1 covers Gauteng only (spec §1, §6)
      attributionControl: { compact: false }, // the OSM attribution stays visible (ODbL)
      // A flat, north-up map: drawing (M5) needs it, and it skips 3D work while panning.
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    m.touchZoomRotate.disableRotation();
    m.addControl(new NavigationControl({ showCompass: false }), 'bottom-left'); // the search box has the top
    if (import.meta.env.DEV) (window as unknown as { __map: MlMap }).__map = m; // for devtools

    m.on('load', () => {
      // MapTiler draws extruded 3D buildings from z15, the most GPU-heavy layer. Use the flat footprints.
      if (m.getLayer('Building 3D')) m.setLayoutProperty('Building 3D', 'visibility', 'none');
      if (m.getLayer('Building')) m.setLayerZoomRange('Building', 13, 24);
      addMapLayers(m);
      setMap(m);
      setView((prev) => nextView(m, prev));
    });
    m.on('moveend', () => setView((prev) => nextView(m, prev)));
    return () => {
      setMap(null);
      m.remove();
    };
  }, [apiKey]);

  // Filters apply in the browser, to the routes of the viewport (§8): instant, no refetch.
  const routeFilters = useMemo(() => toRouteFilters(filters), [filters]);
  const shownRoutes = useMemo(
    () => routes && { ...routes, features: routes.features.filter((f) => matchesFilters(f.properties, routeFilters, now)) },
    [routes, routeFilters, now],
  );
  const filtering = filters.atRank !== null || panelFilterCount(routeFilters) > 0;

  const selectedRouteId = selection?.kind === 'route' ? selection.routeId : null;
  const detail = useRouteDetail(selectedRouteId);
  const viewed = useViewedVersion(detail.data, viewingId);
  const viewedGeometry = (detail.data?.routeId === selectedRouteId && viewed?.submission?.geometry) || null;

  useEffect(() => setData(map, ROUTES_SOURCE, shownRoutes), [map, shownRoutes]);
  useEffect(() => setData(map, RANKS_SOURCE, ranks), [map, ranks]);
  useMiddleDragPan(map);
  useRankTaps(map, !toolActive, setOpenRankId);
  useSelectedRoute(map, selectedRouteId, viewedGeometry);

  const onRouteTap = useCallback((tapped: RouteRef[]) => {
    if (tapped.length === 0) setSelection(null);
    else if (tapped.length === 1) setSelection({ kind: 'route', routeId: tapped[0].routeId });
    else setSelection({ kind: 'choose', routes: tapped });
  }, [setSelection]);
  useRouteTaps(map, !drawingOpen, onRouteTap);
  useRouteHover(map, !drawingOpen);

  const onDrawingOpen = useCallback(
    (open: boolean) => {
      setDrawingOpen(open);
      if (open) setSelection(null);
    },
    [setSelection],
  );

  const openRoute = useCallback(
    (routeId: string) => {
      frameRouteId.current = routeId;
      setSelection({ kind: 'route', routeId });
    },
    [setSelection],
  );

  // The update flow ended: back to the route's drawer, showing the new update if one was saved.
  const onUpdateDone = useCallback(
    (submissionId: string | null) => {
      if (suggestFor) setSelection({ kind: 'route', routeId: suggestFor.routeId }, submissionId);
      setSuggestFor(null);
    },
    [suggestFor, setSelection],
  );

  // Frame a route picked in search or the rank dialog once its path is known, once.
  useEffect(() => {
    const route = detail.data;
    if (!map || !route || route.routeId !== frameRouteId.current) return;
    frameRouteId.current = null;
    map.fitBounds(route.current.bbox, { padding: framePadding(map), maxZoom: 16 });
  }, [map, detail.data, selection]);

  const onPlace = useCallback(
    (place: Place) => {
      if (!map) return;
      if (place.bbox) map.fitBounds(place.bbox, { padding: 40, maxZoom: 16 });
      else map.flyTo({ center: place.center, zoom: 15 });
    },
    [map],
  );
  const onRank = useCallback(
    (rank: Rank) => {
      map?.flyTo({ center: rank.location, zoom: 15 });
      setFilters((f) => ({ ...f, atRank: { rankId: rank.rankId, name: rank.name } }));
    },
    [map],
  );
  const closeDrawer = useCallback(() => setSelection(null), [setSelection]);
  const onSearchRoute = useCallback((route: RouteHit) => openRoute(route.routeId), [openRoute]);

  const panelCount = panelFilterCount(routeFilters);
  const counts = filters.operatingNow && shownRoutes ? operatingCounts(shownRoutes.features.map((f) => f.properties), now) : null;

  return (
    <div className="relative h-dvh w-full overflow-hidden">
      <div
        ref={containerRef}
        className="absolute inset-0 [&.panning_canvas]:cursor-grabbing [&.placing_canvas]:cursor-crosshair [&.rank-hover_canvas]:cursor-pointer [&.route-hover_canvas]:cursor-pointer"
      />
      <div className="pointer-events-none absolute top-3 right-3">
        <AccountButton />
      </div>
      {/* Search, filters and notices share one column: full width on phones (below the account corner). */}
      <div className="pointer-events-none absolute inset-x-3 top-16 z-10 flex flex-col items-start gap-2 sm:top-3 sm:right-auto sm:w-96">
        <div className="flex w-full items-start gap-2">
          <SearchBox apiKey={apiKey} onPlace={onPlace} onRank={onRank} onRoute={onSearchRoute} />
          <button type="button" onClick={() => setFiltersOpen(true)} className={`${BUTTON} shrink-0`}>
            Filters{panelCount > 0 && <span> ({panelCount})</span>}
          </button>
        </div>
        {filters.atRank && (
          <p className="pointer-events-auto flex items-center gap-2 border-2 border-flag-black bg-flag-gold py-1 pr-1 pl-3 text-sm font-bold text-flag-black">
            Routes at {filters.atRank.name}
            <button
              type="button"
              onClick={() => setFilters((f) => ({ ...f, atRank: null }))}
              aria-label={`Show all routes, not only those at ${filters.atRank.name}`}
              className="grid size-7 place-items-center border-2 border-flag-black bg-flag-white font-black focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green"
            >
              ×
            </button>
          </p>
        )}
        <label className="pointer-events-auto flex items-center gap-2 border-2 border-flag-black bg-flag-white px-3 py-1 text-sm font-bold text-flag-black">
          <input
            type="checkbox"
            checked={hidesNew(filters)}
            onChange={(e) => setFilters((f) => setHideNew(f, e.target.checked))}
            className="size-5 accent-flag-green"
          />
          Hide new routes
        </label>
        {counts && (
          <p role="status" className={BUBBLE}>
            {counts.running} running now · {counts.unknown} with unknown hours
          </p>
        )}
        {view.zoom < ROUTES_MIN_ZOOM && <p className={BUBBLE}>Zoom in to see routes</p>}
        {view.zoom >= ROUTES_MIN_ZOOM && filtering && shownRoutes?.features.length === 0 && (
          <p className={BUBBLE}>No routes here match the filters.</p>
        )}
        {error && (
          <p role="alert" className="border-2 border-flag-black bg-flag-gold px-3 py-1 text-sm font-bold text-flag-black">
            Couldn&apos;t load the map data. It will retry as you move the map.
          </p>
        )}
      </div>
      <Drawing
        map={map}
        zoom={view.zoom}
        onToolActive={setToolActive}
        onOpenChange={onDrawingOpen}
        update={suggestFor}
        onUpdateDone={onUpdateDone}
      />
      {selection && !drawingOpen && (
        <RouteDrawer
          selection={selection}
          onSelect={openRoute}
          onClose={closeDrawer}
          viewingId={viewingId}
          onView={setViewingId}
          onSuggestUpdate={setSuggestFor}
        />
      )}
      {openRankId && (
        <RankDialog
          key={openRankId}
          rankId={openRankId}
          onClose={() => setOpenRankId(null)}
          onOpenRoute={(routeId) => {
            setOpenRankId(null);
            openRoute(routeId);
          }}
        />
      )}
      {filtersOpen && <FilterPanel filters={filters} onChange={setFilters} onClose={() => setFiltersOpen(false)} />}
    </div>
  );
}
