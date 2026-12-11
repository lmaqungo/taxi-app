import {
  NearbyRanksResponseSchema,
  RankDetailSchema,
  RankNearbyErrorSchema,
  RankSchema,
  RanksResponseSchema,
  RoutesResponseSchema,
  formatBbox,
  formatLngLat,
  type Bbox,
  type CreateRank,
  type LngLat,
  type NearbyRank,
  type Rank,
  type RankDetail,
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
