import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import { useEffect } from 'react';
import type { RouteDetail } from '@taxi/shared';
import { ROUTE_BASE_LAYERS, SELECTED_SOURCE, routeOpacity } from './layers.ts';

/**
 * Draws the selected route (§6): its path from the detail in gold on top, at any zoom, and
 * the other routes dimmed. With nothing selected the map is back to normal.
 */
export function useSelectedRoute(map: MlMap | null, selectedRouteId: string | null, detail: RouteDetail | null | undefined): void {
  useEffect(() => {
    if (!map) return;
    for (const id of ROUTE_BASE_LAYERS) map.setPaintProperty(id, 'line-opacity', routeOpacity(selectedRouteId));
  }, [map, selectedRouteId]);

  useEffect(() => {
    if (!map) return;
    const shown = selectedRouteId !== null && detail?.routeId === selectedRouteId ? detail : null;
    const data: FeatureCollection = {
      type: 'FeatureCollection',
      features: shown ? [{ type: 'Feature', geometry: shown.geometry, properties: { routeId: shown.routeId } }] : [],
    };
    void map.getSource<GeoJSONSource>(SELECTED_SOURCE)?.setData(data);
  }, [map, selectedRouteId, detail]);
}
