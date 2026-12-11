import type { Map as MlMap, MapLayerMouseEvent } from 'maplibre-gl';
import { useEffect } from 'react';
import { RANKS_HIT_LAYER } from '../map/layers.ts';

/**
 * While `enabled` (no drawing tool active, §7.6), a tap on a rank marker calls `onTap`
 * with its id. Hovering a rank sets the container's `rank-hover` class (pointer cursor,
 * styled in MapView). The tap area is the invisible RANKS_HIT_LAYER, larger than the marker.
 */
export function useRankTaps(map: MlMap | null, enabled: boolean, onTap: (rankId: string) => void): void {
  useEffect(() => {
    if (!map || !enabled) return;
    const container = map.getContainer();
    const onClick = (e: MapLayerMouseEvent) => {
      const rankId: unknown = e.features?.[0]?.properties['rankId'];
      if (typeof rankId === 'string') onTap(rankId);
    };
    const onEnter = () => container.classList.add('rank-hover');
    const onLeave = () => container.classList.remove('rank-hover');
    map.on('click', RANKS_HIT_LAYER, onClick);
    map.on('mouseenter', RANKS_HIT_LAYER, onEnter);
    map.on('mouseleave', RANKS_HIT_LAYER, onLeave);
    return () => {
      map.off('click', RANKS_HIT_LAYER, onClick);
      map.off('mouseenter', RANKS_HIT_LAYER, onEnter);
      map.off('mouseleave', RANKS_HIT_LAYER, onLeave);
      onLeave();
    };
  }, [map, enabled, onTap]);
}
