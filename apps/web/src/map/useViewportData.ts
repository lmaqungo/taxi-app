import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { RANKS_MIN_ZOOM, type Bbox } from '@taxi/shared';
import { fetchRanks, fetchRoutes } from '../api.ts';

const STALE_MS = 60_000;

/**
 * Routes and ranks for the fetched box. A new box (and request) comes only when the
 * viewport leaves the old one; the previous data stays on screen until it arrives.
 * Ranks are fetched only from RANKS_MIN_ZOOM, where their markers appear.
 */
export function useViewportData(box: Bbox | null, zoom: number) {
  const routes = useQuery({
    queryKey: ['routes', box],
    queryFn: ({ signal }) => fetchRoutes(box!, fetch, signal),
    enabled: box !== null,
    placeholderData: keepPreviousData,
    staleTime: STALE_MS,
  });
  const ranks = useQuery({
    queryKey: ['ranks', box],
    queryFn: ({ signal }) => fetchRanks(box!, fetch, signal),
    enabled: box !== null && zoom >= RANKS_MIN_ZOOM,
    placeholderData: keepPreviousData,
    staleTime: STALE_MS,
  });
  return { routes: routes.data, ranks: ranks.data, error: routes.error ?? ranks.error };
}
