import { describe, expect, it } from 'vitest';
import { fetchHealth } from './api.ts';

const healthy = {
  status: 'ok',
  db: { postgis: '3.7.0', pgrouting: '4.0.3', roads: { edges: 10, vertices: 8 } },
};

function stubFetch(status: number, body: unknown): typeof fetch {
  return () =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
}

describe('fetchHealth', () => {
  it('returns the parsed health response', async () => {
    await expect(fetchHealth(stubFetch(200, healthy))).resolves.toEqual(healthy);
  });

  it('accepts a database without imported roads', async () => {
    const noRoads = { ...healthy, db: { ...healthy.db, roads: null } };
    await expect(fetchHealth(stubFetch(200, noRoads))).resolves.toEqual(noRoads);
  });

  it('fails on an HTTP error', async () => {
    await expect(fetchHealth(stubFetch(500, { error: 'internal error' }))).rejects.toThrow('HTTP 500');
  });

  it('fails on a response that does not match the schema', async () => {
    await expect(fetchHealth(stubFetch(200, { status: 'ok' }))).rejects.toThrow();
  });
});
