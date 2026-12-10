import { describe, expect, it } from 'vitest';
import type { Bbox } from '@taxi/shared';
import { fetchRanks, fetchRoutes } from './api.ts';

const BBOX: Bbox = [27.9, -26.1, 28.05, -25.95];
const ID = '5eed0002-0000-4000-8000-000000000001';

const routes = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[27.92, -26.04], [27.94, -26.06]] },
      properties: { routeId: ID, submissionId: ID },
    },
  ],
};
const ranks = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [28.006, -26.018] },
      properties: { rankId: ID, name: 'Fourways Mall' },
    },
  ],
};

function stubFetch(status: number, body: unknown, seen: string[] = []): typeof fetch {
  return (input) => {
    seen.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    return Promise.resolve(
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
    );
  };
}

describe('fetchRoutes', () => {
  it('asks for the bbox and returns the parsed routes', async () => {
    const seen: string[] = [];
    await expect(fetchRoutes(BBOX, stubFetch(200, routes, seen))).resolves.toEqual(routes);
    expect(seen).toEqual(['/api/routes?bbox=27.9,-26.1,28.05,-25.95']);
  });

  it('fails on an HTTP error', async () => {
    await expect(fetchRoutes(BBOX, stubFetch(400, { error: 'invalid input' }))).rejects.toThrow(
      '/api/routes failed: HTTP 400',
    );
  });

  it('fails on a response that does not match the schema', async () => {
    await expect(fetchRoutes(BBOX, stubFetch(200, ranks))).rejects.toThrow();
  });
});

describe('fetchRanks', () => {
  it('asks for the bbox and returns the parsed ranks', async () => {
    const seen: string[] = [];
    await expect(fetchRanks(BBOX, stubFetch(200, ranks, seen))).resolves.toEqual(ranks);
    expect(seen).toEqual(['/api/ranks?bbox=27.9,-26.1,28.05,-25.95']);
  });

  it('fails on a response that does not match the schema', async () => {
    await expect(fetchRanks(BBOX, stubFetch(200, routes))).rejects.toThrow();
  });
});
