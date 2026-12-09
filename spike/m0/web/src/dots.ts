/** Dots input mode (M0 experiment): tap successive dots on the streets; legs are routed between them.
 * Map layers + state hook. The panel is in DotsPanel.tsx. */
import { Marker, type GeoJSONSource, type Map as MlMap, type MapMouseEvent } from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { FeatureCollection } from 'geojson';
import { DEFAULT_NODE_PARAMS, fetchNodeRoute, type NodeParams, type NodeRouteResponse } from './api';
import { DOTS_DEBOUNCE_MS, DOTS_MIN_ZOOM, appendDot, insertDot, moveDot, removeDot, routePoints } from './nodes';
import type { LngLat } from './paint';
import type { Effort } from './files';

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };
const LAYERS = ['legs-casing', 'legs', 'legs-failed'];
const setData = (map: MlMap, id: string, data: FeatureCollection) => (map.getSource(id) as GeoJSONSource | undefined)?.setData(data);

/** Called from the map's load handler, after the brush layers, so legs draw on top. */
export function addDotsLayers(map: MlMap) {
  map.addSource('legs', { type: 'geojson', data: EMPTY });
  map.addSource('legs-failed', { type: 'geojson', data: EMPTY });
  const round = { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' } as const;
  map.addLayer({ id: 'legs-casing', source: 'legs', type: 'line', layout: round, paint: { 'line-color': '#000', 'line-width': 9 } });
  map.addLayer({
    id: 'legs', source: 'legs', type: 'line', layout: round,
    paint: { 'line-color': ['match', ['get', 'status'], 'detour', '#F28C28', '#002395'], 'line-width': 5 },
  });
  map.addLayer({
    id: 'legs-failed', source: 'legs-failed', type: 'line', layout: { ...round, 'line-cap': 'butt' },
    paint: { 'line-color': '#d62828', 'line-width': 4, 'line-dasharray': [2, 1.5] },
  });
}

export type Meta = { dots: LngLat[]; dotOffset: number; hasDestination: boolean };
const newEffort = () => ({ startedAt: null as number | null, inputs: 0, undos: 0, edits: 0 });

export function useDots(
  map: MlMap | null,
  opts: { active: boolean; toolRef: RefObject<string>; origin: LngLat | null; destination: LngLat | null },
) {
  const { active, toolRef, origin, destination } = opts;
  const [dots, setDots] = useState<LngLat[]>([]);
  const [params, setParams] = useState<NodeParams>(DEFAULT_NODE_PARAMS);
  const [result, setResult] = useState<{ res: NodeRouteResponse; meta: Meta } | null>(null);
  const [roundTripMs, setRoundTripMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [effort, setEffort] = useState(newEffort());
  const history = useRef<LngLat[][]>([]);
  const [historySize, setHistorySize] = useState(0);

  // Latest values for the long-lived map handlers.
  const dotsRef = useRef(dots);
  const offsetRef = useRef(origin ? 1 : 0);
  useEffect(() => {
    dotsRef.current = dots;
    offsetRef.current = origin ? 1 : 0;
  }, [dots, origin]);

  const change = useCallback((next: LngLat[], kind: 'inputs' | 'edits') => {
    history.current.push(dotsRef.current);
    setHistorySize(history.current.length);
    dotsRef.current = next;
    setDots(next);
    setEffort((e) => ({ ...e, startedAt: e.startedAt ?? performance.now(), [kind]: e[kind] + 1 }));
  }, []);

  const undo = () => {
    const prev = history.current.pop();
    setHistorySize(history.current.length);
    if (!prev) return;
    setDots(prev);
    setEffort((e) => ({ ...e, undos: e.undos + 1 }));
  };
  const clear = () => {
    history.current = [];
    setHistorySize(0);
    setDots([]);
    setResult(null);
    setEffort(newEffort());
  };
  const load = (nodes: LngLat[], p: NodeParams) => {
    history.current = [];
    setHistorySize(0);
    setDots(nodes);
    setParams({ ...DEFAULT_NODE_PARAMS, ...p });
    setEffort(newEffort());
  };
  const effortNow = (): Effort => ({
    elapsedMs: effort.startedAt === null ? 0 : performance.now() - effort.startedAt,
    inputs: effort.inputs,
    undos: effort.undos,
    edits: effort.edits,
  });

  // Fewer than two points: nothing to show (derived here rather than reset in an effect).
  const shown = routePoints(origin, dots, destination).points.length >= 2 ? result : null;

  // ---- Taps: on a leg = insert into it, elsewhere = next dot ------------------------------------
  const markerTapAt = useRef(0);
  useEffect(() => {
    if (!map) return;
    const onClick = (e: MapMouseEvent) => {
      if (!active || toolRef.current !== 'dots' || performance.now() - markerTapAt.current < 300) return;
      if (map.getZoom() < DOTS_MIN_ZOOM) return setError(`Zoom in to place dots (z${map.getZoom().toFixed(1)} < ${DOTS_MIN_ZOOM}).`);
      setError(null);
      const p = e.lngLat.toArray() as LngLat;
      const { x, y } = e.point;
      const hit = map.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: ['legs', 'legs-failed'] })[0];
      const from = hit?.properties?.from as number | undefined;
      if (from !== undefined) change(insertDot(dotsRef.current, from, offsetRef.current, p), 'edits');
      else change(appendDot(dotsRef.current, p), 'inputs');
    };
    map.on('click', onClick);
    return () => void map.off('click', onClick);
  }, [map, active, toolRef, change]);

  // ---- Dot markers: numbered, draggable, tap to delete, shown where they snapped ---------------
  useEffect(() => {
    if (!map || !active) return;
    const meta = shown?.meta;
    const snappedFor = meta && meta.dots === dots ? shown.res.snapped : null;
    const markers = dots.map((raw, i) => {
      const at = snappedFor?.[i + (meta?.dotOffset ?? 0)] ?? raw;
      const el = document.createElement('div');
      el.className = 'dot';
      el.textContent = String(i + 1);
      let dragged = false;
      const m = new Marker({ element: el, draggable: true }).setLngLat(at).addTo(map);
      m.on('dragstart', () => (dragged = true));
      m.on('dragend', () => change(moveDot(dotsRef.current, i, m.getLngLat().toArray() as LngLat), 'edits'));
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        markerTapAt.current = performance.now();
        if (dragged || toolRef.current !== 'dots') return void (dragged = false);
        change(removeDot(dotsRef.current, i), 'edits');
      });
      return m;
    });
    return () => markers.forEach((m) => m.remove());
  }, [map, active, dots, shown, toolRef, change]);

  // ---- Server: route through A, dots, B -----------------------------------------------------------
  useEffect(() => {
    if (!active) return;
    const { points, dotOffset } = routePoints(origin, dots, destination);
    if (points.length < 2) return;
    const meta: Meta = { dots, dotOffset, hasDestination: destination !== null };
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const t0 = performance.now();
        const res = await fetchNodeRoute(points, params, ctl.signal);
        setRoundTripMs(performance.now() - t0);
        setResult({ res, meta });
        setError(null);
      } catch (err) {
        if (!ctl.signal.aborted) setError(String(err));
      }
    }, DOTS_DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [active, origin, dots, destination, params]);

  // ---- Map layers -------------------------------------------------------------------------------------
  useEffect(() => {
    if (!map) return;
    for (const id of LAYERS) map.setLayoutProperty(id, 'visibility', active ? 'visible' : 'none');
  }, [map, active]);
  useEffect(() => {
    if (!map) return;
    const res = shown?.res;
    const legs = res?.legs ?? [];
    setData(map, 'legs', {
      type: 'FeatureCollection',
      features: legs.filter((l) => l.geometry).map((l) => ({ type: 'Feature', properties: { from: l.from, status: l.status }, geometry: l.geometry! })),
    });
    setData(map, 'legs-failed', {
      type: 'FeatureCollection',
      features: legs.filter((l) => l.status === 'no_path').map((l) => ({
        type: 'Feature', properties: { from: l.from },
        geometry: { type: 'LineString', coordinates: [res!.snapped[l.from], res!.snapped[l.to]] },
      })),
    });
  }, [map, shown]);

  return { dots, params, setParams, result: shown, roundTripMs, error, undo, clear, load, effortNow, canUndo: historySize > 0 };
}

export type DotsState = ReturnType<typeof useDots>;
