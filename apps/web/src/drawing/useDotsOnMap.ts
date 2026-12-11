import { Marker, type GeoJSONSource, type Map as MlMap, type MapMouseEvent } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import { useEffect, useRef } from 'react';
import { DRAW_MIN_ZOOM, type Leg, type LngLat } from '@taxi/shared';
import { LEGS_SOURCE, LEG_LAYERS, NO_PATH_SOURCE, RANKS_HIT_LAYER } from '../map/layers.ts';
import { dotName, endOf, type Dot, type DraftAction, type End } from './dots.ts';

/** A tap on a leg within this many pixels of it inserts a dot (§7.2). */
const LEG_HIT_PX = 6;
/** A map click this soon after a tap on a dot marker belongs to the marker. */
const MARKER_TAP_MS = 300;

interface Options {
  map: MlMap | null;
  /** Add dots is the active tool: taps edit the dots. */
  active: boolean;
  dots: Dot[];
  legs: (Leg | undefined)[];
  dispatch: (action: DraftAction) => void;
  /** A tap on the first or last dot (§7.2: offers to relabel or delete it). */
  onEndTap: (index: number, end: End) => void;
  /** A tap that can't add a dot (zoomed out too far, §7.1.3). */
  onTooFar: () => void;
}

/** Where dot `i` is drawn: where the server snapped it, once known (§7.3.1). */
function shownAt(dots: Dot[], legs: (Leg | undefined)[], i: number): LngLat {
  return legs[i]?.from ?? legs[i - 1]?.to ?? dots[i].at;
}

/** A numbered dot (§7.2): A and B in gold for the ends, a rank end in green. */
function dotElement(name: string, end: End | null, rank: boolean): HTMLElement {
  const el = document.createElement('div');
  // No position utility: MapLibre positions markers, and a Tailwind one would win over its stylesheet.
  const look = end
    ? `size-8 text-sm ${rank ? 'bg-flag-green text-flag-white' : 'bg-flag-gold text-flag-black'}`
    : 'size-6 text-xs bg-flag-white text-flag-black';
  el.className = `grid cursor-pointer place-items-center rounded-full border-[3px] border-flag-black font-black shadow-[2px_2px_0_0_var(--color-flag-black)] ${look}`;
  el.textContent = name;
  el.dataset['dot'] = name;
  return el;
}

const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });

/**
 * The route being drawn on the map (§7.1.6, §7.2): its legs, numbered draggable dots, and
 * what a tap does in Add dots mode. Taps go, in order of priority, to a dot (delete it, or
 * for an end, `onEndTap`), a rank marker (add a dot at the rank), a leg (insert a dot into
 * it), and otherwise the map (add a dot at the end). Ported from the spike's `useDots`.
 */
export function useDotsOnMap({ map, active, dots, legs, dispatch, onEndTap, onTooFar }: Options): void {
  const markerTapAt = useRef(0);

  // ---- Legs -------------------------------------------------------------------------------------
  useEffect(() => {
    if (!map) return;
    const lines = legs.flatMap((l, i): Feature[] =>
      l?.geometry ? [{ type: 'Feature', properties: { leg: i, status: l.status }, geometry: l.geometry }] : [],
    );
    const noPath = legs.flatMap((l, i): Feature[] =>
      l?.status === 'no_path'
        ? [{ type: 'Feature', properties: { leg: i }, geometry: { type: 'LineString', coordinates: [l.from, l.to] } }]
        : [],
    );
    void map.getSource<GeoJSONSource>(LEGS_SOURCE)?.setData(collection(lines));
    void map.getSource<GeoJSONSource>(NO_PATH_SOURCE)?.setData(collection(noPath));
  }, [map, legs]);

  useEffect(() => {
    if (!map) return;
    return () => {
      void map.getSource<GeoJSONSource>(LEGS_SOURCE)?.setData(collection([]));
      void map.getSource<GeoJSONSource>(NO_PATH_SOURCE)?.setData(collection([]));
    };
  }, [map]);

  // ---- Taps -----------------------------------------------------------------------------------
  useEffect(() => {
    if (!map || !active) return;
    const container = map.getContainer();
    container.classList.add('placing');
    const onClick = (e: MapMouseEvent) => {
      if (performance.now() - markerTapAt.current < MARKER_TAP_MS) return;
      if (map.getZoom() < DRAW_MIN_ZOOM) return onTooFar();
      const { x, y } = e.point;
      const rank = map.queryRenderedFeatures(e.point, { layers: [RANKS_HIT_LAYER] })[0];
      if (rank && rank.geometry.type === 'Point') {
        const rankId: unknown = rank.properties['rankId'];
        const name: unknown = rank.properties['name'];
        if (typeof rankId === 'string') {
          const at = rank.geometry.coordinates as LngLat;
          return dispatch({ type: 'append', dot: { at, rankId, ...(typeof name === 'string' ? { rankName: name } : {}) } });
        }
      }
      const at: LngLat = [e.lngLat.lng, e.lngLat.lat];
      const box: [[number, number], [number, number]] = [
        [x - LEG_HIT_PX, y - LEG_HIT_PX],
        [x + LEG_HIT_PX, y + LEG_HIT_PX],
      ];
      const leg: unknown = map.queryRenderedFeatures(box, { layers: LEG_LAYERS })[0]?.properties['leg'];
      if (typeof leg === 'number') return dispatch({ type: 'insert', leg, dot: { at } });
      dispatch({ type: 'append', dot: { at } });
    };
    map.on('click', onClick);
    return () => {
      container.classList.remove('placing');
      map.off('click', onClick);
    };
  }, [map, active, dispatch, onTooFar]);

  // ---- Dots: numbered, draggable, tap to delete -------------------------------------------------
  useEffect(() => {
    if (!map) return;
    const markers = dots.map((dot, i) => {
      const end = endOf(i, dots.length);
      const el = dotElement(dotName(i, dots.length), end, dot.rankId !== undefined);
      el.setAttribute('aria-hidden', 'true');
      let dragged = false;
      const marker = new Marker({ element: el, draggable: active }).setLngLat(shownAt(dots, legs, i)).addTo(map);
      marker.on('dragstart', () => {
        dragged = true;
      });
      marker.on('dragend', () => {
        const { lng, lat } = marker.getLngLat();
        dispatch({ type: 'move', index: i, at: [lng, lat] });
      });
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        markerTapAt.current = performance.now();
        if (dragged) {
          dragged = false;
          return;
        }
        if (!active) return;
        if (end) onEndTap(i, end);
        else dispatch({ type: 'remove', index: i });
      });
      return marker;
    });
    return () => markers.forEach((m) => m.remove());
  }, [map, active, dots, legs, dispatch, onEndTap]);
}
