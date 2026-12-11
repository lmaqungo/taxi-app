import type { FeatureCollection, LineString } from 'geojson';
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import { useEffect } from 'react';
import { ROUTE_BASE_LAYERS, SELECTED_SOURCE, routeOpacity } from './layers.ts';

/**
 * Draws the selected route (§6): the path of the version being looked at (the current one,
 * or a pending update or former version previewed from the drawer) in gold on top, at any
 * zoom, and the other routes dimmed. With nothing selected the map is back to normal.
 */
export function useSelectedRoute(map: MlMap | null, selectedRouteId: string | null, geometry: LineString | null): void {
  useEffect(() => {
    if (!map) return;
    for (const id of ROUTE_BASE_LAYERS) map.setPaintProperty(id, 'line-opacity', routeOpacity(selectedRouteId));
  }, [map, selectedRouteId]);

  useEffect(() => {
    if (!map) return;
    const shown = selectedRouteId !== null ? geometry : null;
    const data: FeatureCollection = {
      type: 'FeatureCollection',
      features: shown ? [{ type: 'Feature', geometry: shown, properties: { routeId: selectedRouteId } }] : [],
    };
    void map.getSource<GeoJSONSource>(SELECTED_SOURCE)?.setData(data);
  }, [map, selectedRouteId, geometry]);
}
