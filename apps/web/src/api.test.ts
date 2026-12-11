import { describe, expect, it } from 'vitest';
import type { Bbox } from '@taxi/shared';
import {
  GEOCODING_URL,
  createRank,
  createRoute,
  deleteRank,
  fetchLegs,
  fetchNearbyRanks,
  fetchRank,
  fetchRanks,
  fetchRoute,
  fetchRoutes,
  fetchSubmission,
  geocode,
  renameRank,
  searchMap,
  suggestUpdate,
  vote,
} from './api.ts';

const BBOX: Bbox = [27.9, -26.1, 28.05, -25.95];
const ID = '5eed0002-0000-4000-8000-000000000001';

const routes = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[27.92, -26.04], [27.94, -26.06]] },
      properties: {
        routeId: ID,
        submissionId: ID,
        name: 'Slovenia Street roadside pickup → Northgate Mall',
        originRankId: null,
        destinationRankId: ID,
        operatingStart: null,
        operatingEnd: null,
        fareCents: null,
        updatedAt: '2026-12-11T10:00:00.000Z',
        status: 'confirmed',
      },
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
  return (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    seen.push(init?.method && init.method !== 'GET' ? `${init.method} ${url}` : url);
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

const nearbyRank = { rankId: ID, name: 'Fourways Mall', location: [28.006, -26.018], distanceM: 42.5 };

describe('fetchNearbyRanks', () => {
  it('asks for "lng,lat" and returns the ranks', async () => {
    const seen: string[] = [];
    await expect(fetchNearbyRanks([28.0062, -26.0176], stubFetch(200, { ranks: [nearbyRank] }, seen))).resolves.toEqual([
      nearbyRank,
    ]);
    expect(seen).toEqual(['/api/ranks/nearby?at=28.0062,-26.0176']);
  });
});

describe('createRank', () => {
  const body = { name: 'Fourways Mall', location: [28.006, -26.018] as [number, number] };

  it('posts JSON and returns the created rank', async () => {
    let sent: RequestInit | undefined;
    const rank = { rankId: ID, name: 'Fourways Mall', location: [28.006, -26.018] };
    const fetchImpl: typeof fetch = (_input, init) => {
      sent = init;
      return Promise.resolve(new Response(JSON.stringify(rank), { status: 201 }));
    };
    await expect(createRank(body, fetchImpl)).resolves.toEqual({ kind: 'created', rank });
    expect(sent?.method).toBe('POST');
    expect(JSON.parse(sent?.body as string)).toEqual(body);
  });

  it('returns the nearby ranks on a rule 4 conflict', async () => {
    const res = { error: 'rank nearby', details: { ranks: [nearbyRank] } };
    await expect(createRank(body, stubFetch(409, res))).resolves.toEqual({ kind: 'nearby', ranks: [nearbyRank] });
  });

  it.each([
    [422, "This area isn't covered yet."],
    [429, 'You can add up to 20 ranks a day. Try again tomorrow.'],
  ])('passes on the server message for HTTP %i', async (status, error) => {
    await expect(createRank(body, stubFetch(status, { error }))).resolves.toEqual({ kind: 'refused', message: error });
  });

  it('asks to log in again on 401', async () => {
    await expect(createRank(body, stubFetch(401, { error: 'sign in required' }))).resolves.toMatchObject({ kind: 'refused' });
  });

  it('throws on an unexpected status', async () => {
    await expect(createRank(body, stubFetch(500, { error: 'internal error' }))).rejects.toThrow('HTTP 500');
  });
});

describe('fetchRank', () => {
  it('returns the rank, or null when it is gone', async () => {
    const rank = { rankId: ID, name: 'Fourways Mall', location: [28.006, -26.018], routeCount: 2, routes: [{ routeId: ID, name: 'A → B' }] };
    const seen: string[] = [];
    await expect(fetchRank(ID, stubFetch(200, rank, seen))).resolves.toEqual(rank);
    expect(seen).toEqual([`/api/ranks/${ID}`]);
    await expect(fetchRank(ID, stubFetch(404, { error: 'rank not found' }))).resolves.toBeNull();
  });
});

describe('renameRank and deleteRank', () => {
  it('send PATCH with the name, and DELETE', async () => {
    const sent: { url: string; method?: string; body?: unknown }[] = [];
    const fetchImpl: typeof fetch = (input, init) => {
      sent.push({ url: input as string, method: init?.method, body: init?.body ? JSON.parse(init.body as string) : undefined });
      return Promise.resolve(new Response(null, { status: 204 }));
    };
    await expect(renameRank(ID, 'Bree Rank', fetchImpl)).resolves.toEqual({ kind: 'done' });
    await expect(deleteRank(ID, fetchImpl)).resolves.toEqual({ kind: 'done' });
    expect(sent).toEqual([
      { url: `/api/ranks/${ID}`, method: 'PATCH', body: { name: 'Bree Rank' } },
      { url: `/api/ranks/${ID}`, method: 'DELETE', body: undefined },
    ]);
  });

  it.each([
    [409, "Used by 2 routes, so it can't be deleted."],
    [429, 'You can rename or delete up to 5 ranks a day. Try again tomorrow.'],
  ])('pass on the server message for HTTP %i', async (status, error) => {
    await expect(deleteRank(ID, stubFetch(status, { error }))).resolves.toEqual({ kind: 'refused', message: error });
  });

  it('say so when the rank is gone', async () => {
    await expect(renameRank(ID, 'Bree Rank', stubFetch(404, { error: 'rank not found' }))).resolves.toEqual({
      kind: 'refused',
      message: 'This rank is no longer on the map.',
    });
  });
});

describe('fetchLegs', () => {
  const leg = {
    from: [28.0435, -26.20455],
    to: [28.046, -26.20424],
    fromStreet: 'Albertina Sisulu Road',
    toStreet: 'Albertina Sisulu Road',
    status: 'ok',
    lengthM: 252.1,
    straightM: 251.6,
    geometry: { type: 'LineString', coordinates: [[28.0435, -26.20455], [28.046, -26.20424]] },
  };
  const runs: [number, number][][] = [[[28.0435, -26.20455], [28.046, -26.20424]]];

  it('returns the parsed legs', async () => {
    await expect(fetchLegs(runs, undefined, stubFetch(200, { runs: [[leg]] }))).resolves.toEqual({ kind: 'legs', runs: [[leg]] });
  });

  it('passes on the server\'s refusal', async () => {
    await expect(fetchLegs(runs, undefined, stubFetch(422, { error: "This area isn't covered yet." }))).resolves.toEqual({
      kind: 'refused',
      message: "This area isn't covered yet.",
    });
  });

  it('fails on other errors', async () => {
    await expect(fetchLegs(runs, undefined, stubFetch(500, { error: 'internal error' }))).rejects.toThrow('HTTP 500');
  });
});

describe('createRoute', () => {
  const body = { points: [{ at: [28.0435, -26.20455] as [number, number] }, { at: [28.046, -26.20424] as [number, number] }] };

  it('returns the new route', async () => {
    const created = { routeId: ID, submissionId: ID };
    await expect(createRoute(body, stubFetch(201, created))).resolves.toEqual({ kind: 'created', route: created });
  });

  it.each([
    [422, { error: 'The start and the end must be at least 50 m apart.' }, 'The start and the end must be at least 50 m apart.'],
    [429, { error: 'You can add up to 10 routes a day. Try again tomorrow.' }, 'You can add up to 10 routes a day. Try again tomorrow.'],
    [401, {}, 'Log in again to add a route.'],
    [400, { error: 'invalid input' }, 'Check the details and try again.'],
  ])('turns HTTP %i into a message', async (status, json, message) => {
    await expect(createRoute(body, stubFetch(status, json))).resolves.toEqual({ kind: 'refused', message });
  });
});

const version = {
  submissionId: ID,
  state: 'current',
  authorName: 'Thandi',
  createdAt: '2026-03-04T10:00:00.000Z',
  name: 'A → B',
  origin: { name: 'A', rankId: null },
  destination: { name: 'B', rankId: ID },
  nickname: null,
  operatingStart: '05:00',
  operatingEnd: '20:00',
  operatingNote: null,
  fareCents: 1800,
  fareReportedAt: '2026-03-04T10:00:00.000Z',
  geometry: { type: 'LineString', coordinates: [[27.92, -26.04], [27.94, -26.06]] },
  bbox: [27.92, -26.06, 27.94, -26.04],
};

describe('fetchRoute', () => {
  it('returns the route detail, or null when it is gone', async () => {
    const detail = {
      routeId: ID,
      name: 'A → B',
      status: 'new',
      updatedAt: '2026-03-04T10:00:00.000Z',
      round: null,
      current: { ...version, net: 2, roundScore: null, myVote: 1, mine: false },
      pending: [],
      history: [{ submissionId: ID, authorName: 'Sipho', createdAt: '2026-01-04T10:00:00.000Z', replacedAt: '2026-03-04T10:00:00.000Z' }],
    };
    const seen: string[] = [];
    await expect(fetchRoute(ID, stubFetch(200, detail, seen))).resolves.toEqual(detail);
    expect(seen).toEqual([`/api/routes/${ID}`]);
    await expect(fetchRoute(ID, stubFetch(404, { error: 'route not found' }))).resolves.toBeNull();
    await expect(fetchRoute(ID, stubFetch(500, {}))).rejects.toThrow('HTTP 500');
  });
});

describe('fetchSubmission', () => {
  it('returns a version to preview, or null when it is gone', async () => {
    const body = { ...version, state: 'history', routeId: ID };
    const seen: string[] = [];
    await expect(fetchSubmission(ID, stubFetch(200, body, seen))).resolves.toEqual(body);
    expect(seen).toEqual([`/api/submissions/${ID}`]);
    await expect(fetchSubmission(ID, stubFetch(404, {}))).resolves.toBeNull();
  });
});

describe('vote', () => {
  it('puts a vote, deletes a withdrawn one, and returns the new scores', async () => {
    const seen: string[] = [];
    const result = { net: 3, roundScore: null, myVote: 1 };
    await expect(vote(ID, 1, stubFetch(200, result, seen))).resolves.toEqual({ kind: 'done', result });
    await expect(vote(ID, null, stubFetch(200, { ...result, myVote: null }, seen))).resolves.toMatchObject({ kind: 'done' });
    expect(seen).toEqual([`PUT /api/submissions/${ID}/vote`, `DELETE /api/submissions/${ID}/vote`]);
  });

  it.each([
    [403, { error: "You can't vote on your own route." }, "You can't vote on your own route."],
    [409, { error: "Former versions can't be voted on." }, "Former versions can't be voted on."],
    [429, { error: 'You can vote up to 200 times a day. Try again tomorrow.' }, 'You can vote up to 200 times a day. Try again tomorrow.'],
    [401, {}, 'Log in again to vote.'],
  ])('turns HTTP %i into a message', async (status, json, message) => {
    await expect(vote(ID, -1, stubFetch(status, json))).resolves.toEqual({ kind: 'refused', message });
  });
});

describe('suggestUpdate', () => {
  const body = { points: [{ at: [28.0435, -26.20455] as [number, number] }, { at: [28.046, -26.20424] as [number, number] }] };

  it('posts the update and returns it with the end of its round', async () => {
    const created = { routeId: ID, submissionId: ID, roundEndsAt: '2026-12-25T10:00:00.000Z' };
    const seen: string[] = [];
    await expect(suggestUpdate(ID, body, stubFetch(201, created, seen))).resolves.toEqual({ kind: 'created', update: created });
    expect(seen).toEqual([`POST /api/routes/${ID}/updates`]);
  });

  it.each([
    [404, { error: 'This route is no longer on the map.' }, 'This route is no longer on the map.'],
    [401, {}, 'Log in again to suggest an update.'],
  ])('turns HTTP %i into a message', async (status, json, message) => {
    await expect(suggestUpdate(ID, body, stubFetch(status, json))).resolves.toEqual({ kind: 'refused', message });
  });
});

describe('searchMap', () => {
  it('sends the query encoded and parses ranks and routes', async () => {
    const seen: string[] = [];
    const body = { ranks: [{ rankId: ID, name: 'Bree', location: [28.04, -26.2] }], routes: [{ routeId: ID, name: 'A → B', nickname: null }] };
    await expect(searchMap('main & reef', stubFetch(200, body, seen))).resolves.toEqual(body);
    expect(seen).toEqual(['/api/search?q=main%20%26%20reef']);
  });
});

describe('geocode', () => {
  it('asks MapTiler for places in the covered region and keeps name, centre and bbox', async () => {
    const seen: string[] = [];
    const body = {
      type: 'FeatureCollection',
      features: [
        { id: 'place.1', place_name: 'Soweto, Gauteng, South Africa', center: [27.86, -26.26], bbox: [27.8, -26.3, 27.95, -26.2], text: 'Soweto' },
        { id: 'poi.2', place_name: 'Bree Street', center: [28.04, -26.2] },
      ],
    };
    await expect(geocode('soweto', 'KEY', stubFetch(200, body, seen))).resolves.toEqual([
      { id: 'place.1', name: 'Soweto, Gauteng, South Africa', center: [27.86, -26.26], bbox: [27.8, -26.3, 27.95, -26.2] },
      { id: 'poi.2', name: 'Bree Street', center: [28.04, -26.2], bbox: null },
    ]);
    const url = new URL(seen[0]);
    expect(`${url.origin}${url.pathname}`).toBe(`${GEOCODING_URL}/soweto.json`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ key: 'KEY', country: 'za', bbox: '27.1,-26.97,29.15,-25.06', autocomplete: 'true' });
  });

  it('throws when MapTiler refuses (e.g. a key without geocoding)', async () => {
    await expect(geocode('soweto', 'KEY', stubFetch(403, {}))).rejects.toThrow('HTTP 403');
  });
});
