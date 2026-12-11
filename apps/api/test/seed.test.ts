// The seed (pnpm db:seed): real M0 routes r1–r3 and their ranks, idempotent.
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { RanksResponseSchema, RoutesResponseSchema, type Bbox } from '@taxi/shared';
import { insertSyntheticRoutes } from '../src/geo/seed.ts';
import { fillMissingStreets } from '../src/geo/submissions.ts';
import { insertTestRoute, insertTestSubmission } from '../src/geo/testing.ts';
import { routesInBbox } from '../src/geo/viewport.ts';
import { SEED_USER, seed } from '../src/seed.ts';
import { inRollback, testApp } from './helpers.ts';

const { pool, prisma, auth, app } = testApp();

// North-west Johannesburg: Cosmo City, Northgate, Fourways.
const SEED_AREA: Bbox = [27.9, -26.08, 28.02, -26.0];

afterAll(async () => {
  await prisma.$disconnect();
  await pool.end();
});

async function counts() {
  const [users, ranks, routes, submissions] = await Promise.all([
    prisma.user.count(),
    prisma.rank.count(),
    prisma.route.count(),
    prisma.submission.count(),
  ]);
  return { users, ranks, routes, submissions };
}

describe('seed', () => {
  it('can run twice without adding rows', async () => {
    await seed(pool, prisma, auth);
    const before = await counts();
    await seed(pool, prisma, auth);
    expect(await counts()).toEqual(before);
  });

  it('shows r1–r3 on the map, each path running from its origin to its destination (rule 9)', async () => {
    const data = await seed(pool, prisma, auth);
    const res = await request(app).get('/api/routes').query({ bbox: SEED_AREA.join(',') }).expect(200);
    const fc = RoutesResponseSchema.parse(res.body);

    for (const r of data.routes) {
      const feature = fc.features.find((f) => f.properties.routeId === r.routeId);
      expect(feature, r.key).toBeDefined();
      expect(feature!.properties.submissionId).toBe(r.submissionId);
      expect(feature!.geometry.coordinates[0]).toEqual(r.origin);
      expect(feature!.geometry.coordinates.at(-1)).toEqual(r.destination);
    }
  });

  it('puts the four ranks on the map, with rank endpoints on their routes', async () => {
    const data = await seed(pool, prisma, auth);
    const res = await request(app).get('/api/ranks').query({ bbox: SEED_AREA.join(',') }).expect(200);
    const names = RanksResponseSchema.parse(res.body).features.map((f) => f.properties.name);
    expect(names).toEqual(expect.arrayContaining(['Northgate Mall', 'Cosmo City Ext 8', 'Fourways Mall', 'Cosmo City Ext 0']));

    const submissions = await prisma.submission.findMany({
      where: { id: { in: data.routes.map((r) => r.submissionId) } },
      select: { id: true, authorId: true, state: true, originRankId: true, destinationRankId: true },
    });
    expect(submissions.every((s) => s.authorId === SEED_USER.id && s.state === 'current')).toBe(true);
    const r1 = data.routes.find((r) => r.key === 'r1')!;
    expect(submissions.find((s) => s.id === r1.submissionId)?.originRankId).toBeNull(); // roadside pickup
  });
});

describe('fillMissingStreets (§4)', () => {
  it('names roadside ends that have no street, once, and leaves rank ends and labels alone', () =>
    inRollback(pool, async (client) => {
      const routeId = await insertTestRoute(client);
      // Albertina Sisulu Road, in the CBD road fixture.
      const id = await insertTestSubmission(client, {
        routeId,
        authorId: SEED_USER.id,
        origin: [28.0435, -26.20455],
        destination: [28.046, -26.20424],
        destinationStreet: 'Kept Street',
      });
      expect(await fillMissingStreets(client)).toBeGreaterThanOrEqual(1);
      const { rows } = await client.query<{ origin_street: string | null; destination_street: string | null }>(
        'SELECT origin_street, destination_street FROM submission WHERE id = $1',
        [id],
      );
      expect(rows[0]).toEqual({ origin_street: 'Albertina Sisulu Road', destination_street: 'Kept Street' });
      expect(await fillMissingStreets(client)).toBe(0);
    }));
});

describe('insertSyntheticRoutes (bench)', () => {
  it('copies template routes into the box as current submissions', () =>
    inRollback(pool, async (client) => {
      const data = await seed(pool, prisma, auth);
      const box: Bbox = [22.0, -32.0, 22.5, -31.5];
      const ids = await insertSyntheticRoutes(client, {
        templateSubmissionIds: data.routes.map((r) => r.submissionId),
        copies: 7,
        bbox: box,
        authorId: SEED_USER.id,
      });
      expect(ids).toHaveLength(7);
      const fc = await routesInBbox(client, box);
      expect(fc.features.map((f) => f.properties.routeId).sort()).toEqual([...ids].sort());
      for (const f of fc.features) {
        for (const [lng, lat] of f.geometry.coordinates) {
          expect(lng).toBeGreaterThanOrEqual(box[0]);
          expect(lng).toBeLessThanOrEqual(box[2]);
          expect(lat).toBeGreaterThanOrEqual(box[1]);
          expect(lat).toBeLessThanOrEqual(box[3]);
        }
      }
    }));
});
