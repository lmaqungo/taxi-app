// GET /api/routes and GET /api/ranks (spec §6): which rows the viewport shows, and input validation.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RanksResponseSchema, RoutesResponseSchema, type Bbox, type LngLat } from '@taxi/shared';
import { insertTestRank, insertTestRoute, insertTestSubmission } from '../src/geo/testing.ts';
import { ranksInBbox, routesInBbox } from '../src/geo/viewport.ts';
import { inRollback, testApp } from './helpers.ts';

const { pool, prisma, app } = testApp();
const author = { id: `test-${randomUUID()}`, name: `Test author ${randomUUID()}`, email: `${randomUUID()}@example.test` };

// A box in the Karoo, far from the seed data, so other rows never land in it.
const BOX: Bbox = [22.0, -32.0, 22.1, -31.9];
const INSIDE: [LngLat, LngLat] = [
  [22.02, -31.98],
  [22.05, -31.95],
];
const OUTSIDE: [LngLat, LngLat] = [
  [22.3, -31.98],
  [22.35, -31.95],
];

beforeAll(async () => {
  await prisma.user.create({ data: author });
});

afterAll(async () => {
  await prisma.user.delete({ where: { id: author.id } });
  await prisma.$disconnect();
  await pool.end();
});

async function addRoute(
  client: pg.PoolClient,
  endpoints: [LngLat, LngLat],
  extra: { state?: 'current' | 'pending' | 'history'; deletedAt?: Date } = {},
) {
  const routeId = await insertTestRoute(client);
  const submissionId = await insertTestSubmission(client, {
    routeId,
    authorId: author.id,
    origin: endpoints[0],
    destination: endpoints[1],
    state: extra.state ?? 'current',
    replacedAt: extra.state === 'history' ? new Date() : null,
    deletedAt: extra.deletedAt ?? null,
  });
  return { routeId, submissionId };
}

describe('routesInBbox', () => {
  it('returns current submissions crossing the box, as GeoJSON lines', () =>
    inRollback(pool, async (client) => {
      const shown = await addRoute(client, INSIDE);
      // A route that only passes through the box, with both endpoints outside it.
      const crossing = await addRoute(client, [
        [21.95, -31.95],
        [22.15, -31.95],
      ]);
      await addRoute(client, OUTSIDE);

      const fc = RoutesResponseSchema.parse(await routesInBbox(client, BOX));
      const ids = fc.features.map(({ properties: { routeId, submissionId } }) => ({ routeId, submissionId }));
      expect(ids.sort((a, b) => a.routeId.localeCompare(b.routeId))).toEqual(
        [shown, crossing].sort((a, b) => a.routeId.localeCompare(b.routeId)),
      );
      const line = fc.features.find((f) => f.properties.routeId === shown.routeId)!;
      expect(line.geometry.coordinates).toEqual(INSIDE);
    }));

  it('excludes pending, history and soft-deleted submissions', () =>
    inRollback(pool, async (client) => {
      const { routeId } = await addRoute(client, INSIDE);
      await insertTestSubmission(client, { routeId, authorId: author.id, origin: INSIDE[0], state: 'pending' });
      await insertTestSubmission(client, {
        routeId,
        authorId: author.id,
        origin: INSIDE[0],
        state: 'history',
        replacedAt: new Date(),
      });
      await addRoute(client, INSIDE, { deletedAt: new Date() });

      const fc = await routesInBbox(client, BOX);
      expect(fc.features).toHaveLength(1);
      expect(fc.features[0]!.properties.routeId).toBe(routeId);
    }));

  it('returns an empty collection for an empty box', () =>
    inRollback(pool, async (client) => {
      expect(await routesInBbox(client, BOX)).toEqual({ type: 'FeatureCollection', features: [] });
    }));
});

describe('ranksInBbox', () => {
  it('returns ranks in the box, without soft-deleted ones', () =>
    inRollback(pool, async (client) => {
      const shown = await insertTestRank(client, { name: 'Karoo Rank', location: INSIDE[0], createdById: author.id });
      await insertTestRank(client, { name: 'Gone', location: INSIDE[1], createdById: author.id, deletedAt: new Date() });
      await insertTestRank(client, { name: 'Elsewhere', location: OUTSIDE[0], createdById: author.id });

      const fc = RanksResponseSchema.parse(await ranksInBbox(client, BOX));
      expect(fc.features).toEqual([
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: INSIDE[0] },
          properties: { rankId: shown, name: 'Karoo Rank' },
        },
      ]);
    }));
});

describe.each(['/api/routes', '/api/ranks'])('GET %s', (path) => {
  it('returns a FeatureCollection that is never cached', async () => {
    const res = await request(app).get(path).query({ bbox: BOX.join(',') }).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect((res.body as { type: string }).type).toBe('FeatureCollection');
  });

  it.each([
    ['missing', {}],
    ['malformed', { bbox: '22,-32,22.1' }],
    ['inverted', { bbox: '22.1,-32,22,-31.9' }],
    ['too large', { bbox: '20,-34,25,-29' }],
  ])('rejects a %s bbox with 400', async (_label, query) => {
    const res = await request(app).get(path).query(query).expect(400);
    expect((res.body as { error: string }).error).toBe('invalid input');
  });
});
