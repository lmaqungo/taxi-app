import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl';
import { useEffect } from 'react';
import { RANKS_HIT_LAYER, ROUTES_HIT_LAYER } from './layers.ts';
import { distinctRoutes, type RouteRef } from './routeHover.ts';

/**
 * While `enabled` (the drawing toolbar is closed), a tap on the map calls `onTap` with
 * every route under it (§6): one opens its drawer, several offer a "Routes here" list,
 * none (a tap on the empty map) closes the drawer. A tap on a rank marker is left to
 * the rank dialog (useRankTaps).
 */
export function useRouteTaps(map: MlMap | null, enabled: boolean, onTap: (routes: RouteRef[]) => void): void {
  useEffect(() => {
    if (!map || !enabled) return;
    const onClick = (e: MapMouseEvent) => {
      if (map.queryRenderedFeatures(e.point, { layers: [RANKS_HIT_LAYER] }).length > 0) return;
      onTap(distinctRoutes(map.queryRenderedFeatures(e.point, { layers: [ROUTES_HIT_LAYER] })));
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [map, enabled, onTap]);
}
