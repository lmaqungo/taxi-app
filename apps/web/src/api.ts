import {
  CreatedRouteSchema,
  CreatedUpdateSchema,
  SubmissionResponseSchema,
  VoteResultSchema,
  LegsResponseSchema,
  NearbyRanksResponseSchema,
  RankDetailSchema,
  RankNearbyErrorSchema,
  RankSchema,
  RanksResponseSchema,
  RouteDetailSchema,
  RoutesResponseSchema,
  SEARCH_LIMIT,
  SearchResponseSchema,
  GeocodingResponseSchema,
  COVERAGE_BBOX,
  formatBbox,
  formatLngLat,
  type Bbox,
  type CreateRank,
  type CreateRoute,
  type CreatedRoute,
  type CreatedUpdate,
  type SubmissionResponse,
  type VoteResult,
  type VoteValue,
  type Leg,
  type LngLat,
  type NearbyRank,
  type Rank,
  type RankDetail,
  type RouteDetail,
  type SearchResponse,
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

/** GET /api/ranks/nearby: ranks within the rule 4 radius of a point, nearest first. */
export async function fetchNearbyRanks(at: LngLat, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<NearbyRank[]> {
  const body = await getJson(`/api/ranks/nearby?at=${formatLngLat(at)}`, fetchImpl, signal);
  return NearbyRanksResponseSchema.parse(body).ranks;
}

export type CreateRankResult =
  | { kind: 'created'; rank: Rank }
  /** Rule 4: ranks are nearby and the duplicate wasn't confirmed. */
  | { kind: 'nearby'; ranks: NearbyRank[] }
  /** Refused, with a message for the user (not covered, daily limit, invalid name, signed out). */
  | { kind: 'refused'; message: string };

const errorMessage = (body: unknown): string | undefined =>
  typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string' ? body.error : undefined;

/** POST /api/ranks. Fails (throws) only on network errors and unexpected responses. */
export async function createRank(body: CreateRank, fetchImpl: typeof fetch = fetch): Promise<CreateRankResult> {
  const res = await fetchImpl('/api/ranks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json: unknown = await res.json().catch(() => null);
  if (res.status === 201) return { kind: 'created', rank: RankSchema.parse(json) };
  if (res.status === 409) return { kind: 'nearby', ranks: RankNearbyErrorSchema.parse(json).details.ranks };
  if (res.status === 401) return { kind: 'refused', message: 'Log in again to add a rank.' };
  if (res.status === 400) return { kind: 'refused', message: 'Check the rank name and try again.' };
  if (res.status === 422 || res.status === 429) {
    return { kind: 'refused', message: errorMessage(json) ?? 'The rank could not be added.' };
  }
  throw new Error(`/api/ranks failed: HTTP ${res.status}`);
}

/** GET /api/ranks/:rankId: the rank dialog. Null when the rank is gone (404). */
export async function fetchRank(rankId: string, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<RankDetail | null> {
  const res = await fetchImpl(`/api/ranks/${encodeURIComponent(rankId)}`, { signal: signal ?? null });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`/api/ranks/:rankId failed: HTTP ${res.status}`);
  return RankDetailSchema.parse(await res.json());
}

export type RankChangeResult = { kind: 'done' } | { kind: 'refused'; message: string };

/** Messages for the refusals of rename and delete (§7.6). */
function changeRefusal(status: number, body: unknown): RankChangeResult | null {
  if (status === 401) return { kind: 'refused', message: 'Log in again to change this rank.' };
  if (status === 400) return { kind: 'refused', message: 'Check the rank name and try again.' };
  if (status === 404) return { kind: 'refused', message: 'This rank is no longer on the map.' };
  if (status === 409 || status === 429) return { kind: 'refused', message: errorMessage(body) ?? 'The rank could not be changed.' };
  return null;
}

/** PATCH /api/ranks/:rankId. Fails (throws) only on network errors and unexpected responses. */
export async function renameRank(rankId: string, name: string, fetchImpl: typeof fetch = fetch): Promise<RankChangeResult> {
  const res = await fetchImpl(`/api/ranks/${encodeURIComponent(rankId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (res.ok) return { kind: 'done' };
  const refused = changeRefusal(res.status, await res.json().catch(() => null));
  if (refused) return refused;
  throw new Error(`/api/ranks/:rankId failed: HTTP ${res.status}`);
}

/** DELETE /api/ranks/:rankId. Fails (throws) only on network errors and unexpected responses. */
export async function deleteRank(rankId: string, fetchImpl: typeof fetch = fetch): Promise<RankChangeResult> {
  const res = await fetchImpl(`/api/ranks/${encodeURIComponent(rankId)}`, { method: 'DELETE' });
  if (res.ok) return { kind: 'done' };
  const refused = changeRefusal(res.status, await res.json().catch(() => null));
  if (refused) return refused;
  throw new Error(`/api/ranks/:rankId failed: HTTP ${res.status}`);
}

export type LegsResult =
  | { kind: 'legs'; runs: Leg[][] }
  /** Refused, with a message for the user (not covered, signed out). */
  | { kind: 'refused'; message: string };

/** POST /api/legs: the street path of each run of points (§7.1.6). Throws on network errors and unexpected responses. */
export async function fetchLegs(runs: LngLat[][], signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<LegsResult> {
  const res = await fetchImpl('/api/legs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ runs }),
    signal: signal ?? null,
  });
  const json: unknown = await res.json().catch(() => null);
  if (res.ok) return { kind: 'legs', runs: LegsResponseSchema.parse(json).runs };
  if (res.status === 401) return { kind: 'refused', message: 'Log in again to draw a route.' };
  if (res.status === 422) return { kind: 'refused', message: errorMessage(json) ?? 'These dots could not be routed.' };
  throw new Error(`/api/legs failed: HTTP ${res.status}`);
}

export type CreateRouteResult = { kind: 'created'; route: CreatedRoute } | { kind: 'refused'; message: string };

/** POST /api/routes: save a new route (§7.1.9). Throws only on network errors and unexpected responses. */
export async function createRoute(body: CreateRoute, fetchImpl: typeof fetch = fetch): Promise<CreateRouteResult> {
  const res = await fetchImpl('/api/routes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json: unknown = await res.json().catch(() => null);
  if (res.status === 201) return { kind: 'created', route: CreatedRouteSchema.parse(json) };
  if (res.status === 401) return { kind: 'refused', message: 'Log in again to add a route.' };
  if (res.status === 400) return { kind: 'refused', message: 'Check the details and try again.' };
  if (res.status === 422 || res.status === 429) {
    return { kind: 'refused', message: errorMessage(json) ?? 'The route could not be added.' };
  }
  throw new Error(`/api/routes failed: HTTP ${res.status}`);
}

/** GET /api/routes/:routeId: the detail drawer (§6). Null when the route is gone (404). */
export async function fetchRoute(routeId: string, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<RouteDetail | null> {
  const res = await fetchImpl(`/api/routes/${encodeURIComponent(routeId)}`, { signal: signal ?? null });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`/api/routes/:routeId failed: HTTP ${res.status}`);
  return RouteDetailSchema.parse(await res.json());
}

export type SuggestUpdateResult = { kind: 'created'; update: CreatedUpdate } | { kind: 'refused'; message: string };

/** POST /api/routes/:routeId/updates: suggest a route update (§7.4). Throws only on network errors and unexpected responses. */
export async function suggestUpdate(routeId: string, body: CreateRoute, fetchImpl: typeof fetch = fetch): Promise<SuggestUpdateResult> {
  const res = await fetchImpl(`/api/routes/${encodeURIComponent(routeId)}/updates`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json: unknown = await res.json().catch(() => null);
  if (res.status === 201) return { kind: 'created', update: CreatedUpdateSchema.parse(json) };
  if (res.status === 401) return { kind: 'refused', message: 'Log in again to suggest an update.' };
  if (res.status === 400) return { kind: 'refused', message: 'Check the details and try again.' };
  if (res.status === 404 || res.status === 422 || res.status === 429) {
    return { kind: 'refused', message: errorMessage(json) ?? 'The update could not be saved.' };
  }
  throw new Error(`/api/routes/:routeId/updates failed: HTTP ${res.status}`);
}

/** GET /api/submissions/:submissionId: one version, to preview from the version history (§6). Null when gone. */
export async function fetchSubmission(
  submissionId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<SubmissionResponse | null> {
  const res = await fetchImpl(`/api/submissions/${encodeURIComponent(submissionId)}`, { signal: signal ?? null });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`/api/submissions/:submissionId failed: HTTP ${res.status}`);
  return SubmissionResponseSchema.parse(await res.json());
}

export type VoteOutcome = { kind: 'done'; result: VoteResult } | { kind: 'refused'; message: string };

/**
 * PUT (a value) or DELETE (null) /api/submissions/:submissionId/vote: cast, change or
 * withdraw a vote (rule 15). Throws only on network errors and unexpected responses.
 */
export async function vote(submissionId: string, value: VoteValue | null, fetchImpl: typeof fetch = fetch): Promise<VoteOutcome> {
  const res = await fetchImpl(`/api/submissions/${encodeURIComponent(submissionId)}/vote`, {
    method: value === null ? 'DELETE' : 'PUT',
    headers: { 'content-type': 'application/json' },
    ...(value === null ? {} : { body: JSON.stringify({ value }) }),
  });
  const json: unknown = await res.json().catch(() => null);
  if (res.ok) return { kind: 'done', result: VoteResultSchema.parse(json) };
  if (res.status === 401) return { kind: 'refused', message: 'Log in again to vote.' };
  if ([403, 404, 409, 429].includes(res.status)) return { kind: 'refused', message: errorMessage(json) ?? 'Your vote could not be saved.' };
  throw new Error(`/api/submissions/:submissionId/vote failed: HTTP ${res.status}`);
}

/** GET /api/search: ranks by name and routes by end name or nickname (§8). */
export async function searchMap(q: string, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<SearchResponse> {
  const body = await getJson(`/api/search?q=${encodeURIComponent(q)}`, fetchImpl, signal);
  return SearchResponseSchema.parse(body);
}

/** A place from MapTiler's geocoding (§8): where to move the map. */
export interface Place {
  id: string;
  name: string;
  /** Where it is, and the area to frame when it has one. */
  center: LngLat;
  bbox: [number, number, number, number] | null;
}

/** Base URL of MapTiler's geocoding API. */
export const GEOCODING_URL = 'https://api.maptiler.com/geocoding';

/**
 * Places matching `q` inside the covered region (§8: MapTiler, not public Nominatim).
 * Called from the browser with the map's key; nothing about the user is sent.
 */
export async function geocode(q: string, key: string, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<Place[]> {
  const params = new URLSearchParams({
    key,
    bbox: COVERAGE_BBOX.join(','),
    country: 'za',
    autocomplete: 'true',
    limit: String(SEARCH_LIMIT),
    language: 'en',
  });
  const res = await fetchImpl(`${GEOCODING_URL}/${encodeURIComponent(q)}.json?${params}`, { signal: signal ?? null });
  if (!res.ok) throw new Error(`geocoding failed: HTTP ${res.status}`);
  return GeocodingResponseSchema.parse(await res.json()).features.map((f) => ({
    id: f.id,
    name: f.place_name,
    center: f.center,
    bbox: f.bbox ?? null,
  }));
}
