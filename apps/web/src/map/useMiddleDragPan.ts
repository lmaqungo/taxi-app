import type { Map as MlMap } from 'maplibre-gl';
import { useEffect } from 'react';

/**
 * Desktop: drag with the middle mouse button to pan (spec §10), ported from the M0 spike.
 * MapLibre only pans with the left button. Listening on the map container (not just the
 * canvas) lets the drag start over a marker too. While dragging, the container has the
 * `panning` class (styled in MapView).
 */
export function useMiddleDragPan(map: MlMap | null): void {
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
        // Pointer already gone (released before this ran); the drag simply ends on pointerup.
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
}
