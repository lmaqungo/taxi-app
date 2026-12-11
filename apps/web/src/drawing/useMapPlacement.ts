import { Marker, type Map as MlMap, type MapMouseEvent } from 'maplibre-gl';
import { useEffect } from 'react';
import { DRAW_MIN_ZOOM, type LngLat } from '@taxi/shared';

/** The draft rank's marker: a gold disc, shown where the new rank will go. */
function draftElement(): HTMLElement {
  const el = document.createElement('div');
  // No `relative` or other position utility: MapLibre positions markers absolutely, and a
  // Tailwind utility would win over its stylesheet.
  el.className =
    'pointer-events-none size-6 rounded-full border-[3px] border-flag-black bg-flag-gold shadow-[2px_2px_0_0_var(--color-flag-black)]';
  el.setAttribute('aria-hidden', 'true');
  return el;
}

/**
 * While `active`, a tap on the map (from DRAW_MIN_ZOOM, §7.1.3) calls `onTap`, and the
 * map container has the `placing` class (crosshair cursor, styled in MapView). `draft`
 * is drawn as a marker until it is null.
 */
export function useMapPlacement(map: MlMap | null, active: boolean, draft: LngLat | null, onTap: (at: LngLat) => void): void {
  useEffect(() => {
    if (!map || !active) return;
    const container = map.getContainer();
    container.classList.add('placing');
    const onClick = (e: MapMouseEvent) => {
      if (map.getZoom() < DRAW_MIN_ZOOM) return;
      onTap([e.lngLat.lng, e.lngLat.lat]);
    };
    map.on('click', onClick);
    return () => {
      container.classList.remove('placing');
      map.off('click', onClick);
    };
  }, [map, active, onTap]);

  useEffect(() => {
    if (!map || !draft) return;
    const marker = new Marker({ element: draftElement() }).setLngLat(draft).addTo(map);
    return () => {
      marker.remove();
    };
  }, [map, draft]);
}
