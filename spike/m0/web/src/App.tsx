import { Map as MlMap, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 locates its worker relative to its own module, which Vite's dep
// pre-bundling relocates. Let Vite bundle the worker and hand MapLibre the URL.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

setWorkerUrl(maplibreWorkerUrl);
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FeatureCollection } from 'geojson';
import { BRUSH_DEFAULT_PX, BRUSH_MAX_PX, BRUSH_MIN_PX, DRAW_MIN_ZOOM, clampWidth, smoothStroke, type Pt } from './brush';
import { createAreaCache, type Area, type LngLat, type Stroke } from './paint';
import { DEFAULT_PARAMS, fetchCovered, fetchPath, type CoveredResponse, type Params, type PathResponse } from './api';
import { download, stamp, type DotsFixture, type Effort, type Fixture, type Reference } from './files';
import { addDotsLayers, useDots } from './dots';
import { DotsPanel } from './DotsPanel';
import { DOTS_MIN_ZOOM } from './nodes';

const KEY = import.meta.env.VITE_MAPTILER_KEY as string | undefined;
const JHB_CBD: LngLat = [28.0436, -26.2023];
const DEBOUNCE_MS = 400; // spec §7.1.5 [S]

type Tool = 'pan' | 'brush' | 'dots' | 'origin' | 'destination';
type InputMode = 'brush' | 'dots';

/** Brush-mode map layers, hidden while comparing with Dots mode. */
const BRUSH_LAYERS = ['strokes', 'covered-casing', 'covered', 'path-casing', 'path', 'gaps-casing', 'gaps'];

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

/** Width stays fixed on the ground: w0 = widthPx / 2^zoomDrawn, rendered as w0 * 2^zoom. */
function strokesFC(strokes: Stroke[], resolved: Stroke[] = []): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: strokes.map((s, i) => ({
      type: 'Feature',
      // resolved: the server has answered for this stroke, so it fades and the streets show instead.
      properties: { w0: s.widthPx / 2 ** s.zoom, resolved: resolved[i] === s },
      geometry: s.coordinates.length === 1
        ? { type: 'LineString', coordinates: [s.coordinates[0], s.coordinates[0]] }
        : { type: 'LineString', coordinates: s.coordinates },
    })),
  };
}

function lineFC(lines: { type: 'LineString'; coordinates: LngLat[] }[]): FeatureCollection {
  return { type: 'FeatureCollection', features: lines.map((g) => ({ type: 'Feature', properties: {}, geometry: g })) };
}

function setData(map: MlMap | null, id: string, data: FeatureCollection) {
  (map?.getSource(id) as GeoJSONSource | undefined)?.setData(data);
}

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [map, setMap] = useState<MlMap | null>(null); // set once the style has loaded
  const [zoom, setZoom] = useState(12);

  const [tool, setTool] = useState<Tool>('pan');
  const [inputMode, setInputMode] = useState<InputMode>('brush');
  // Brush effort, for the Brush vs Dots comparison (Dots keeps its own in useDots).
  const brushEffort = useRef({ startedAt: null as number | null, inputs: 0, undos: 0 });
  const [widthPx, setWidthPx] = useState(BRUSH_DEFAULT_PX);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  // Painted area for a given strokes array. Computed off the input path (see effect below).
  const [painted, setPainted] = useState<{ strokes: Stroke[]; area: Area | null }>({ strokes: [], area: null });
  const [resolvedStrokes, setResolvedStrokes] = useState<Stroke[]>([]);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const clearInkRef = useRef<() => void>(() => undefined);
  const [origin, setOrigin] = useState<LngLat | null>(null);
  const [destination, setDestination] = useState<LngLat | null>(null);
  const [params, setParams] = useState<Params>(DEFAULT_PARAMS);
  const [routeId, setRouteId] = useState('r1');

  const [covered, setCovered] = useState<CoveredResponse | null>(null);
  const [path, setPath] = useState<PathResponse | null>(null);
  const [roundTripMs, setRoundTripMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<Reference | null>(null);

  // Refs read by the long-lived pointer handlers.
  const toolRef = useRef(tool);
  const widthRef = useRef(widthPx);
  const spaceRef = useRef(false);
  useEffect(() => {
    toolRef.current = tool;
    widthRef.current = widthPx;
  }, [tool, widthPx]);

  // Union strokes into one area a tick after the stroke lands, so the finished stroke is
  // drawn first; the cache makes each new stroke one union instead of all of them.
  const areaOf = useMemo(() => createAreaCache(), []);
  useEffect(() => {
    const t = setTimeout(() => setPainted({ strokes, area: areaOf(strokes) }), 0);
    return () => clearTimeout(t);
  }, [strokes, areaOf]);
  const area = painted.strokes === strokes ? painted.area : null;
  const canDraw = zoom >= (inputMode === 'dots' ? DOTS_MIN_ZOOM : DRAW_MIN_ZOOM);
  const dots = useDots(map, { active: inputMode === 'dots', toolRef, origin, destination });

  // ---- Map setup -------------------------------------------------------------------------
  useEffect(() => {
    if (!containerRef.current || !KEY) return;
    const m = new MlMap({
      container: containerRef.current,
      style: `https://api.maptiler.com/maps/streets-v2/style.json?key=${KEY}`,
      center: JHB_CBD,
      zoom: 12,
      attributionControl: { compact: false }, // OSM attribution stays visible (ODbL)
      // Painting needs a flat, north-up map; this also skips 3D work while panning.
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    m.touchZoomRotate.disableRotation();
    m.addControl(new NavigationControl({ showCompass: false }), 'top-left');
    mapRef.current = m;
    if (import.meta.env.DEV) (window as unknown as { __m0map: MlMap }).__m0map = m; // for debugging in devtools

    m.on('load', () => {
      const map = m;
      // MapTiler draws extruded 3D buildings from z15, exactly where painting happens, and
      // they are the most GPU-heavy layer. Use the flat building footprints instead.
      if (map.getLayer('Building 3D')) map.setLayoutProperty('Building 3D', 'visibility', 'none');
      if (map.getLayer('Building')) map.setLayerZoomRange('Building', 13, 24);
      const widthByZoom = ['interpolate', ['exponential', 2], ['zoom'], 0, ['get', 'w0'], 24, ['*', ['get', 'w0'], 2 ** 24]];
      map.addSource('strokes', { type: 'geojson', data: EMPTY });
      map.addSource('covered', { type: 'geojson', data: EMPTY });
      map.addSource('path', { type: 'geojson', data: EMPTY });
      map.addSource('gaps', { type: 'geojson', data: EMPTY });
      map.addSource('reference', { type: 'geojson', data: EMPTY });
      const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
      map.addLayer({
        id: 'strokes', source: 'strokes', type: 'line', layout: round,
        paint: {
          'line-color': '#FFB612',
          'line-opacity': ['case', ['get', 'resolved'], 0.12, 0.45],
          'line-width': widthByZoom as never,
        },
      });
      map.addLayer({ id: 'covered-casing', source: 'covered', type: 'line', layout: round, paint: { 'line-color': '#111', 'line-width': 7 } });
      map.addLayer({ id: 'covered', source: 'covered', type: 'line', layout: round, paint: { 'line-color': '#FFB612', 'line-width': 4 } });
      map.addLayer({ id: 'reference', source: 'reference', type: 'line', layout: round, paint: { 'line-color': '#007A4D', 'line-width': 3, 'line-dasharray': [1, 1.5] } });
      map.addLayer({ id: 'path-casing', source: 'path', type: 'line', layout: round, paint: { 'line-color': '#000', 'line-width': 10 } });
      map.addLayer({ id: 'path', source: 'path', type: 'line', layout: round, paint: { 'line-color': '#002395', 'line-width': 6 } });
      // Unpainted parts of the path: red dashes on white, replacing the blue there.
      map.addLayer({ id: 'gaps-casing', source: 'gaps', type: 'line', layout: round, paint: { 'line-color': '#fff', 'line-width': 10 } });
      map.addLayer({ id: 'gaps', source: 'gaps', type: 'line', layout: { 'line-join': 'round' }, paint: { 'line-color': '#d62828', 'line-width': 5, 'line-dasharray': [1.2, 1] } });
      addDotsLayers(map);
      setMap(m);
    });
    // One decimal is all the UI needs; React skips re-renders when the value is unchanged.
    m.on('zoom', () => setZoom(Math.round(m.getZoom() * 10) / 10));
    return () => {
      setMap(null);
      m.remove();
    };
  }, []);

  // ---- Interaction mode --------------------------------------------------------------------
  useEffect(() => {
    if (!map) return;
    if (tool === 'brush') {
      map.dragPan.disable();
      map.doubleClickZoom.disable();
    } else {
      map.dragPan.enable();
      map.doubleClickZoom.enable();
    }
    map.getCanvas().style.cursor = tool === 'pan' ? '' : 'crosshair';
  }, [tool, map]);

  // Desktop: hold space while dragging to pan in draw mode (spec §10 [S]).
  useEffect(() => {
    const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e) || spaceRef.current) return;
      spaceRef.current = true;
      if (toolRef.current === 'brush') mapRef.current?.dragPan.enable();
      e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      spaceRef.current = false;
      if (toolRef.current === 'brush') mapRef.current?.dragPan.disable();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // Desktop: drag with the middle mouse button to pan, whatever tool is active. MapLibre only
  // pans with the left button, so this is handled here. Listening on the map container (not just
  // the canvas) lets the drag start over a dot or pin marker too.
  useEffect(() => {
    if (!map) return;
    const el = map.getContainer();
    let drag: { id: number; x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 1) return;
      e.preventDefault();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      el.classList.add('panning');
      try {
        el.setPointerCapture(e.pointerId); // keeps panning if the cursor leaves the map
      } catch {
        // Pointer already gone (e.g. released before this ran); the drag simply ends on pointerup.
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      map.panBy([drag.x - e.clientX, drag.y - e.clientY], { duration: 0 });
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      el.classList.remove('panning');
    };
    // Stops the browser's middle-click autoscroll and its paste-on-middle-click on Linux.
    const noAutoscroll = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault();
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('mousedown', noAutoscroll);
    el.addEventListener('auxclick', noAutoscroll);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('mousedown', noAutoscroll);
      el.removeEventListener('auxclick', noAutoscroll);
    };
  }, [map]);

  // ---- Brush (pointer events) --------------------------------------------------------------
  // The stroke being drawn goes on a 2D canvas over the map, one segment per pointer event.
  // Pushing it through a GeoJSON source instead means re-tiling the whole stroke in MapLibre's
  // worker on every move, which lags. The finished stroke moves into the map layer on release.
  useEffect(() => {
    const ink = inkRef.current;
    if (!map || !ink) return;
    const ctx = ink.getContext('2d')!;
    const el = map.getCanvasContainer();
    const touches = new Set<number>();
    let active: { id: number; raw: Pt[]; zoom: number; width: number } | null = null;
    let pending = false; // a finished stroke is still on the ink, waiting for the map layer

    const toPt = (e: PointerEvent): Pt => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const toLngLat = (pts: Pt[]): LngLat[] => pts.map((p) => map.unproject(p).toArray() as LngLat);
    const style = (width: number) => {
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = ctx.fillStyle = '#FFB612'; // opaque; the canvas itself is translucent
    };
    const dot = (p: Pt, width: number) => {
      ctx.beginPath();
      ctx.arc(p[0], p[1], width / 2, 0, Math.PI * 2);
      ctx.fill();
    };
    const segment = (a: Pt, b: Pt) => {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    };
    const clear = () => ctx.clearRect(0, 0, ink.width, ink.height);
    const redraw = () => {
      clear();
      if (!active) return;
      style(active.width);
      dot(active.raw[0], active.width);
      for (let i = 1; i < active.raw.length; i++) segment(active.raw[i - 1], active.raw[i]);
    };
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      ink.width = Math.round(ink.clientWidth * dpr);
      ink.height = Math.round(ink.clientHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw();
    };
    resize();
    clearInkRef.current = () => {
      if (!pending) return;
      pending = false;
      redraw(); // keeps a stroke that is in progress
    };
    const cancel = () => {
      active = null;
      redraw();
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') touches.add(e.pointerId);
      if (toolRef.current !== 'brush' || spaceRef.current) return;
      if (touches.size > 1) return cancel(); // two fingers: let MapLibre pan/zoom
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (map.getZoom() < DRAW_MIN_ZOOM) return;
      active = { id: e.pointerId, raw: [toPt(e)], zoom: map.getZoom(), width: widthRef.current };
      el.setPointerCapture(e.pointerId);
      style(active.width);
      dot(active.raw[0], active.width);
    };
    const onMove = (e: PointerEvent) => {
      if (!active || e.pointerId !== active.id) return;
      // Coalesced events: every sample the device took since the last frame, for a smooth line.
      for (const ev of e.getCoalescedEvents?.() ?? [e]) {
        const p = toPt(ev);
        segment(active.raw[active.raw.length - 1], p);
        active.raw.push(p);
      }
    };
    const onUp = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (!active || e.pointerId !== active.id) return;
      const stroke: Stroke = { coordinates: toLngLat(smoothStroke(active.raw)), widthPx: active.width, zoom: active.zoom };
      active = null;
      pending = true; // ink stays until the map layer has drawn the stroke
      brushEffort.current.startedAt ??= performance.now();
      brushEffort.current.inputs += 1;
      setStrokes((s) => [...s, stroke]);
    };
    const onCancel = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (active?.id === e.pointerId) cancel();
    };
    // Ink is in screen pixels, so it can't follow the map: drop a finished stroke when the map moves.
    const onMapMove = () => {
      if (!active && pending) clearInkRef.current();
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    map.on('resize', resize);
    map.on('move', onMapMove);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancel);
      map.off('resize', resize);
      map.off('move', onMapMove);
      clearInkRef.current = () => undefined;
    };
  }, [map]);

  // ---- Pins ---------------------------------------------------------------------------------
  useEffect(() => {
    if (!map) return;
    const onClick = (e: MapMouseEvent) => {
      const p = e.lngLat.toArray() as LngLat;
      if (toolRef.current === 'origin') setOrigin(p);
      if (toolRef.current === 'destination') setDestination(p);
    };
    map.on('click', onClick);
    return () => void map.off('click', onClick);
  }, [map]);

  usePin(map, origin, 'A', '#007A4D', setOrigin);
  usePin(map, destination, 'B', '#d62828', setDestination);

  // ---- Render painted strokes / results ------------------------------------------------------
  useEffect(() => {
    if (!map) return;
    setData(map, 'strokes', strokesFC(strokes, resolvedStrokes));
    let raf = 0;
    const onData = (e: { sourceId?: string }) => {
      if (e.sourceId !== 'strokes' || !map.isSourceLoaded('strokes')) return;
      map.off('sourcedata', onData);
      raf = requestAnimationFrame(() => (raf = requestAnimationFrame(() => clearInkRef.current())));
    };
    map.on('sourcedata', onData);
    return () => {
      map.off('sourcedata', onData);
      cancelAnimationFrame(raf);
    };
  }, [map, strokes, resolvedStrokes]);
  useEffect(() => setData(map, 'covered', lineFC(covered?.segments.map((s) => s.geometry) ?? [])), [map, covered]);
  useEffect(() => {
    const ok = path && 'geometry' in path;
    setData(map, 'path', lineFC(ok ? [path.geometry] : []));
    setData(map, 'gaps', lineFC(ok ? path.gaps.map((g) => g.geometry) : []));
  }, [map, path]);
  useEffect(() => setData(map, 'reference', lineFC(reference ? [reference.geometry] : [])), [map, reference]);

  // ---- Debounced server calls (§7.1.5 highlight, §7.1.7 path) --------------------------------
  const run = useCallback(
    async (signal: AbortSignal) => {
      setError(null);
      if (!area) {
        setCovered(null);
        setPath(null);
        setResolvedStrokes([]);
        return;
      }
      try {
        const forStrokes = painted.strokes;
        setCovered(await fetchCovered(area, params.coverage, signal));
        setResolvedStrokes(forStrokes);
        if (origin && destination) {
          const t0 = performance.now();
          const res = await fetchPath(area, origin, destination, params, signal);
          setRoundTripMs(performance.now() - t0);
          setPath(res);
        } else {
          setPath(null);
        }
      } catch (err) {
        if (!signal.aborted) setError(String(err));
      }
    },
    [area, painted.strokes, origin, destination, params],
  );
  useEffect(() => {
    if (!map) return;
    for (const id of BRUSH_LAYERS) map.setLayoutProperty(id, 'visibility', inputMode === 'brush' ? 'visible' : 'none');
  }, [map, inputMode]);
  useEffect(() => {
    if (inputMode !== 'brush') return;
    const ctl = new AbortController();
    const t = setTimeout(() => void run(ctl.signal), DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [run, inputMode]);

  // ---- Fixtures --------------------------------------------------------------------------------
  const brushEffortNow = (): Effort => ({
    elapsedMs: brushEffort.current.startedAt === null ? 0 : performance.now() - brushEffort.current.startedAt,
    inputs: brushEffort.current.inputs,
    undos: brushEffort.current.undos,
    edits: 0,
  });
  const exportFixture = (expect: 'ok' | 'gap') => {
    if (inputMode === 'dots') {
      if (!dots.result?.res.geometry) return setError('Place A, the dots and B first, until every leg is drawn.');
      const name = window.prompt(`Dots fixture name for ${routeId}`, `${routeId}-dots`);
      if (!name) return;
      const f: DotsFixture = {
        kind: 'm0-dots-fixture', routeId, name, createdAt: new Date().toISOString(),
        origin, destination, nodes: dots.dots, params: dots.params, effort: dots.effortNow(),
      };
      return download(`${name}.${stamp()}.dots.json`, f);
    }
    if (!area || !origin || !destination) return setError('Paint and place both pins first.');
    const name = window.prompt(`Fixture name for ${routeId} (${expect})`, `${routeId}-${expect === 'ok' ? 'careless' : 'gap'}`);
    if (!name) return;
    const f: Fixture = {
      kind: 'm0-fixture', routeId, name, createdAt: new Date().toISOString(), expect, strokes, area, origin, destination, params,
      effort: brushEffortNow(),
    };
    download(`${name}.${stamp()}.fixture.json`, f);
  };
  const saveReference = () => {
    const geometry = inputMode === 'dots' ? dots.result?.res.geometry : path && 'geometry' in path ? path.geometry : null;
    if (!geometry || !origin || !destination) return setError('Place A and B and compute a full path first.');
    const name = window.prompt(`Reference name for ${routeId}`, `${routeId}-reference`);
    if (!name) return;
    const r: Reference = { kind: 'm0-reference', routeId, name, createdAt: new Date().toISOString(), origin, destination, geometry };
    download(`${routeId}.reference.json`, r);
  };
  const loadFile = async (file: File) => {
    try {
      const data = JSON.parse(await file.text()) as Fixture | DotsFixture | Reference;
      setRouteId(data.routeId);
      if (data.kind === 'm0-reference') return setReference(data);
      setOrigin(data.origin);
      setDestination(data.destination);
      if (data.kind === 'm0-dots-fixture') {
        setInputMode('dots');
        setTool('dots');
        dots.load(data.nodes, data.params);
        const pts = [data.origin, ...data.nodes, data.destination].filter((p): p is LngLat => p !== null);
        if (pts.length) mapRef.current?.fitBounds(bboxOfPoints(pts), { padding: 60, maxZoom: 16 });
        return;
      }
      setInputMode('brush');
      setStrokes(data.strokes);
      setParams({ ...DEFAULT_PARAMS, ...data.params });
      mapRef.current?.fitBounds(bboxOf(data.strokes), { padding: 60 });
    } catch (err) {
      setError(`Could not load ${file.name}: ${String(err)}`);
    }
  };

  /**
   * Starts over: the current mode's strokes or dots, pins A and B, and everything drawn from them.
   * (Keeping the pins left Dots mode routing A straight to B, which looked like a stray highlight.)
   */
  const clearAll = () => {
    setOrigin(null);
    setDestination(null);
    setError(null);
    if (inputMode === 'dots') return dots.clear();
    setStrokes([]);
    setPath(null);
    setCovered(null);
    brushEffort.current = { startedAt: null, inputs: 0, undos: 0 };
  };
  const undo = () => {
    if (inputMode === 'dots') return dots.undo();
    brushEffort.current.undos += 1;
    setStrokes((s) => s.slice(0, -1));
  };
  const switchMode = (m: InputMode) => {
    setInputMode(m);
    setError(null);
    if (tool === 'brush' || tool === 'dots') setTool(m);
  };

  if (!KEY) {
    return <div className="missing-key">Set <code>VITE_MAPTILER_KEY</code> in <code>spike/m0/web/.env.local</code> and restart <code>pnpm dev</code>.</div>;
  }

  const num = (k: keyof Params, v: string) => setParams((p) => ({ ...p, [k]: Number(v) }));

  return (
    <>
      <div ref={containerRef} className="map" />
      <canvas ref={inkRef} className="ink" aria-hidden="true" />

      <aside className="panel">
        <h1>M0 spike: paint → path</h1>
        <label>Route id <input value={routeId} onChange={(e) => setRouteId(e.target.value)} size={6} /></label>
        {inputMode === 'brush' ? (
          <>
          <fieldset>
            <legend>Thresholds (§7.3)</legend>
            <label>coverage <input type="number" step="0.05" min="0.05" max="1" value={params.coverage} onChange={(e) => num('coverage', e.target.value)} /></label>
            <label>penalty × <input type="number" step="1" min="1" value={params.penalty} onChange={(e) => num('penalty', e.target.value)} /></label>
            <label>gap tolerance <input type="number" step="0.01" min="0" max="1" value={params.gapTolerance} onChange={(e) => num('gapTolerance', e.target.value)} /></label>
            <label>margin m <input type="number" step="50" min="0" value={params.marginM} onChange={(e) => num('marginM', e.target.value)} /></label>
            <label>mode <select value={params.mode} onChange={(e) => setParams((p) => ({ ...p, mode: e.target.value as Params['mode'] }))}>
              <option value="soft">soft (penalty)</option>
              <option value="hard">hard (painted only)</option>
            </select></label>
            <label>search <select value={params.search} onChange={(e) => setParams((p) => ({ ...p, search: e.target.value as Params['search'] }))}>
              <option value="bbox">bbox + margin (spec)</option>
              <option value="corridor">corridor (experiment)</option>
            </select></label>
            <label>pins snap to <select value={params.snap} onChange={(e) => setParams((p) => ({ ...p, snap: e.target.value as Params['snap'] }))}>
              <option value="edge">street at pin (proposed)</option>
              <option value="vertex">nearest junction (spec)</option>
            </select></label>
          </fieldset>
          <Result path={path} covered={covered} roundTripMs={roundTripMs} gapTolerance={params.gapTolerance} />
          <Legend />
          </>
        ) : (
          <DotsPanel dots={dots} />
        )}
        {(error ?? (inputMode === 'dots' ? dots.error : null)) && <p className="error">{error ?? dots.error}</p>}
        <div className="row">
          <button onClick={() => exportFixture('ok')}>Export fixture</button>
          <button disabled={inputMode === 'dots'} onClick={() => exportFixture('gap')}>Export gap fixture</button>
        </div>
        <div className="row">
          <button onClick={saveReference}>Save as reference</button>
          <label className="file">Load…<input type="file" accept=".json" onChange={(e) => e.target.files?.[0] && void loadFile(e.target.files[0])} /></label>
        </div>
      </aside>

      <div className="toolbar" role="toolbar" aria-label="Drawing tools">
        <span className="mode" role="group" aria-label="Input mode">
          <button aria-pressed={inputMode === 'brush'} onClick={() => switchMode('brush')}>Brush</button>
          <button aria-pressed={inputMode === 'dots'} onClick={() => switchMode('dots')}>Dots</button>
        </span>
        <button aria-pressed={tool === 'pan'} onClick={() => setTool('pan')}>Pan</button>
        {inputMode === 'brush' ? (
          <>
            <button aria-pressed={tool === 'brush'} disabled={!canDraw} onClick={() => setTool('brush')}>Paint</button>
            <label className="width">
              {widthPx}px
              <input type="range" min={BRUSH_MIN_PX} max={BRUSH_MAX_PX} value={widthPx} onChange={(e) => setWidthPx(clampWidth(Number(e.target.value)))} />
            </label>
          </>
        ) : (
          <button aria-pressed={tool === 'dots'} disabled={!canDraw} onClick={() => setTool('dots')}>Add dots</button>
        )}
        <button aria-pressed={tool === 'origin'} onClick={() => setTool('origin')}>A origin</button>
        <button aria-pressed={tool === 'destination'} onClick={() => setTool('destination')}>B destination</button>
        <button disabled={inputMode === 'brush' ? !strokes.length : !dots.canUndo} onClick={undo}>Undo</button>
        <button onClick={clearAll}>Clear</button>
        {!canDraw && <span className="hint">zoom in to draw (z{zoom.toFixed(1)} &lt; {inputMode === 'dots' ? DOTS_MIN_ZOOM : DRAW_MIN_ZOOM})</span>}
        {canDraw && tool === 'brush' && <span className="hint">drag to paint · middle-drag or hold space to pan</span>}
        {canDraw && tool === 'dots' && <span className="hint">tap streets in order · drag or middle-drag to pan · tap a leg to insert · drag a dot to move · tap it to delete</span>}
      </div>
    </>
  );
}

/** Draggable A/B marker; dragging it re-runs the path computation. */
function usePin(map: MlMap | null, p: LngLat | null, label: string, color: string, set: (p: LngLat) => void) {
  useEffect(() => {
    if (!map || !p) return;
    const el = document.createElement('div');
    el.className = 'pin';
    el.style.background = color;
    el.textContent = label;
    const m = new Marker({ element: el, draggable: true }).setLngLat(p).addTo(map);
    m.on('dragend', () => set(m.getLngLat().toArray() as LngLat));
    return () => void m.remove();
  }, [map, p, label, color, set]);
}

function bboxOf(strokes: Stroke[]): [LngLat, LngLat] {
  return bboxOfPoints(strokes.flatMap((s) => s.coordinates));
}

function bboxOfPoints(pts: LngLat[]): [LngLat, LngLat] {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
}

function Legend() {
  return (
    <ul className="legend" aria-label="Map legend">
      <li><span className="sw brush" /> your brush strokes (fade once read)</li>
      <li><span className="sw covered" /> streets your paint covers</li>
      <li><span className="sw path" /> path along painted streets</li>
      <li><span className="sw gap" /> path on streets you didn't paint (filled in by the router)</li>
    </ul>
  );
}

function Result({ path, covered, roundTripMs, gapTolerance }: { path: PathResponse | null; covered: CoveredResponse | null; roundTripMs: number | null; gapTolerance: number }) {
  return (
    <dl className="result">
      <dt>covered segments</dt>
      <dd>{covered ? `${covered.segments.length} (${covered.timingMs.toFixed(0)} ms)` : '–'}</dd>
      <dt>status</dt>
      <dd className={`status ${path?.status ?? ''}`}>{path?.status ?? 'place A and B'}</dd>
      {path && 'lengthM' in path && (
        <>
          <dt>length</dt>
          <dd>{(path.lengthM / 1000).toFixed(2)} km</dd>
          <dt>unpainted</dt>
          <dd>{(path.unpaintedShare * 100).toFixed(1)}% ({path.unpaintedM.toFixed(0)} m, {path.gaps.length} gap{path.gaps.length === 1 ? '' : 's'})</dd>
          {path.status === 'gap' && (
            <dd className="explain">
              More than {Math.round(gapTolerance * 100)}% of the path runs on streets you didn't paint (red dashes). Paint those
              streets, or move a pin.
            </dd>
          )}
        </>
      )}
      {path && (
        <>
          <dt>server</dt>
          <dd>{path.timingMs.toFixed(0)} ms{roundTripMs !== null && ` · round trip ${roundTripMs.toFixed(0)} ms`}</dd>
        </>
      )}
    </dl>
  );
}
