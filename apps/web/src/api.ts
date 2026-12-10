import {
  RanksResponseSchema,
  RoutesResponseSchema,
  formatBbox,
  type Bbox,
  type RanksResponse,
  type RoutesResponse,
} from '@taxi/shared';

async function getJson(url: string, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<unknown> {
  const res = await fetchImpl(url, { signal: signal ?? null });
  if (!res.ok) throw new Error(`${url.split('?')[0]} failed: HTTP ${res.status}`);
  return res.json();
}

/** GET /api/routes: each Route's current submission in the bbox. */
export async function fetchRoutes(bbox: Bbox, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<RoutesResponse> {
  const body = await getJson(`/api/routes?bbox=${formatBbox(bbox)}`, fetchImpl, signal);
  return RoutesResponseSchema.parse(body);
}

/** GET /api/ranks: the ranks in the bbox. */
export async function fetchRanks(bbox: Bbox, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<RanksResponse> {
  const body = await getJson(`/api/ranks?bbox=${formatBbox(bbox)}`, fetchImpl, signal);
  return RanksResponseSchema.parse(body);
}
