import { Marker, type Map as MlMap, type MapGeoJSONFeature, type MapMouseEvent } from 'maplibre-gl';
import { useEffect } from 'react';
import { RANKS_HIT_LAYER, ROUTE_HOVER_LAYERS, ROUTES_HIT_LAYER, routeIdFilter } from './layers.ts';
import { distinctRoutes, nearestPointOnLines, tagLines, type ScreenPoint } from './routeHover.ts';

/** True on devices with a mouse (or trackpad): touch screens have no hover. */
const canHover = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;

/** The lines of a rendered route feature, in screen pixels. */
function screenLines(map: MlMap, f: MapGeoJSONFeature): ScreenPoint[][] {
  const g = f.geometry;
  const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
  return lines.map((line) => line.map(([lng, lat]) => map.project([lng, lat])));
}

/**
 * The name tag (§6 [S]): the route names in a box, held a short leader line away from
 * the route. MapLibre positions it (anchor at the bottom of the leader), so it needs no
 * inline styles. Visual only: the same names are reachable by tapping the route.
 */
function tagElement(): { el: HTMLElement; setLines(lines: string[]): void } {
  const el = document.createElement('div');
  el.className = 'pointer-events-none flex flex-col items-center';
  el.setAttribute('aria-hidden', 'true');
  el.dataset['routeTag'] = '';
  const box = document.createElement('div');
  box.className =
    'flex w-max max-w-64 flex-col border-2 border-flag-black bg-flag-white px-2 py-1 text-sm font-bold text-flag-black shadow-[3px_3px_0_0_var(--color-flag-black)]';
  const leader = document.createElement('div');
  leader.className = 'h-6 w-0.5 bg-flag-black';
  el.append(box, leader);
  let shown = '';
  return {
    el,
    setLines(lines) {
      const key = lines.join('\n');
      if (key === shown) return;
      shown = key;
      box.replaceChildren(
        ...lines.map((text) => {
          const line = document.createElement('span');
          line.className = 'break-words';
          line.textContent = text;
          return line;
        }),
      );
    },
  };
}

/**
 * While `enabled` (the drawing toolbar is closed) and on devices with a mouse, hovering a
 * route outlines it in white, on top of the others, and shows a tag with its name next to
 * the route at the point nearest the pointer (§6 [S]). Overlapping routes are outlined
 * together and the tag lists them. Moving the map or leaving the route hides it all.
 */
export function useRouteHover(map: MlMap | null, enabled: boolean): void {
  useEffect(() => {
    if (!map || !enabled || !canHover()) return;
    const container = map.getContainer();
    const tag = tagElement();
    const marker = new Marker({ element: tag.el, anchor: 'bottom' });
    let hovered = '';
    let frame = 0;

    const show = (routeIds: string[]) => {
      const key = routeIds.join(',');
      if (key === hovered) return;
      hovered = key;
      for (const id of ROUTE_HOVER_LAYERS) map.setFilter(id, routeIdFilter(routeIds));
      container.classList.toggle('route-hover', routeIds.length > 0);
    };
    const clear = () => {
      cancelAnimationFrame(frame);
      show([]);
      marker.remove();
    };

    const update = (point: ScreenPoint) => {
      if (map.queryRenderedFeatures([point.x, point.y], { layers: [RANKS_HIT_LAYER] }).length > 0) return clear();
      const features = map.queryRenderedFeatures([point.x, point.y], { layers: [ROUTES_HIT_LAYER] });
      const routes = distinctRoutes(features);
      if (routes.length === 0) return clear();
      show(routes.map((r) => r.routeId));
      const at = nearestPointOnLines(features.flatMap((f) => screenLines(map, f)), point) ?? point;
      tag.setLines(tagLines(routes.map((r) => r.name)));
      marker.setLngLat(map.unproject([at.x, at.y])).addTo(map);
    };

    const onMove = (e: MapMouseEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => update(e.point));
    };

    map.on('mousemove', onMove);
    map.on('mouseout', clear);
    map.on('movestart', clear);
    return () => {
      map.off('mousemove', onMove);
      map.off('mouseout', clear);
      map.off('movestart', clear);
      clear();
    };
  }, [map, enabled]);
}
