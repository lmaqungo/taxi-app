import { HealthResponseSchema, type HealthResponse } from '@taxi/shared';

/** GET /api/health, validated against the shared schema. */
export async function fetchHealth(fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<HealthResponse> {
  const res = await fetchImpl('/api/health', { signal: signal ?? null });
  if (!res.ok) throw new Error(`api health check failed: HTTP ${res.status}`);
  return HealthResponseSchema.parse(await res.json());
}
