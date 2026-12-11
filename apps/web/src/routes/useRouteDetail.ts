import { useQuery } from '@tanstack/react-query';
import { fetchRoute } from '../api.ts';

/** The detail of a route (§6), shared by the drawer and the selected route on the map. */
export function useRouteDetail(routeId: string | null) {
  return useQuery({
    queryKey: ['routes', 'detail', routeId],
    queryFn: ({ signal }) => fetchRoute(routeId!, fetch, signal),
    enabled: routeId !== null,
    staleTime: 30_000,
  });
}
