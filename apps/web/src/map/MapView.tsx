import type { GeoJSON } from 'geojson';
import { Map as MlMap, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl';
// MapLibre locates its worker relative to its own module, which Vite's dep pre-bundling
// relocates, leaving the map blank. Let Vite bundle the worker and hand MapLibre the URL.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useRef, useState } from 'react';
import { ROUTES_MIN_ZOOM, type Bbox, type LngLat } from '@taxi/shared';
import { AccountButton } from '../account/AccountButton.tsx';
import { Drawing } from '../drawing/Drawing.tsx';
import { RankDialog } from '../ranks/RankDialog.tsx';
import { useRankTaps } from '../ranks/useRankTaps.ts';
import { RANKS_SOURCE, ROUTES_SOURCE, addMapLayers } from './layers.ts';
import { useMiddleDragPan } from './useMiddleDragPan.ts';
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

/** The public map (spec §6): every Route's current submission, rank markers, and the drawing toolbar (§7). */
export function MapView({ apiKey }: { apiKey: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null); // set once the style has loaded
  const [view, setView] = useState<View>({ zoom: START.zoom, box: null });
  const { routes, ranks, error } = useViewportData(view.box, view.zoom);
  // A drawing tool takes map taps; with none active, a tap on a rank opens its dialog (§7.6).
  const [toolActive, setToolActive] = useState(false);
  const [openRankId, setOpenRankId] = useState<string | null>(null);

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
    m.addControl(new NavigationControl({ showCompass: false }), 'top-left');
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

  useEffect(() => setData(map, ROUTES_SOURCE, routes), [map, routes]);
  useEffect(() => setData(map, RANKS_SOURCE, ranks), [map, ranks]);
  useMiddleDragPan(map);
  useRankTaps(map, !toolActive, setOpenRankId);

  return (
    <div className="relative h-dvh w-full overflow-hidden">
      <div ref={containerRef} className="absolute inset-0 [&.rank-hover_canvas]:cursor-pointer [&.placing_canvas]:cursor-crosshair [&.panning_canvas]:cursor-grabbing" />
      {/* On phones the notices sit below the account corner so they never overlap it. */}
      <div className="pointer-events-none absolute inset-x-0 top-16 flex flex-col items-center gap-2 px-3 sm:top-3">
        {view.zoom < ROUTES_MIN_ZOOM && (
          <p className="border-2 border-flag-black bg-flag-white px-3 py-1 text-sm font-bold text-flag-black">
            Zoom in to see routes
          </p>
        )}
        {error && (
          <p role="alert" className="border-2 border-flag-black bg-flag-gold px-3 py-1 text-sm font-bold text-flag-black">
            Couldn&apos;t load the map data. It will retry as you move the map.
          </p>
        )}
      </div>
      <div className="pointer-events-none absolute top-3 right-3">
        <AccountButton />
      </div>
      <Drawing map={map} zoom={view.zoom} onToolActive={setToolActive} />
      {openRankId && <RankDialog key={openRankId} rankId={openRankId} onClose={() => setOpenRankId(null)} />}
    </div>
  );
}
