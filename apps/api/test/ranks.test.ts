// Ranks (spec §4, §7.5, §7.6, rule 4, M4): nearby, create, read, rename and delete.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NearbyRanksResponseSchema,
  RANK_CHANGES_PER_DAY,
  RANK_DUPLICATE_RADIUS_M,
  RANKS_PER_DAY,
  RankDetailSchema,
  RankNearbyErrorSchema,
  RankSchema,
  RanksResponseSchema,
  formatLngLat,
  type LngLat,
} from '@taxi/shared';
import { insertTestRank, insertTestRoute, insertTestSubmission } from '../src/geo/testing.ts';
import { testApp } from './helpers.ts';

const { pool, prisma, auth, app } = testApp();
const ORIGIN = new URL(auth.options.baseURL).origin;
const DOMAIN = '@ranks-test.invalid';

/**
 * A fresh spot for each test, inside the covered region but far from the seed data:
 * the rural south-east corner of the Gauteng bbox, spread out so tests never meet.
 */
function freshSpot(): LngLat {
  return [28.8 + Math.random() * 0.3, -26.9 + Math.random() * 0.15];
}

/** A point `metres` due north of `at`. One degree of latitude is ~110.8 km at these latitudes. */
function north([lng, lat]: LngLat, metres: number): LngLat {
  return [lng, lat + metres / 110_800];
}

async function signedIn() {
  const agent = request.agent(app);
  const email = `${randomUUID()}${DOMAIN}`;
  await agent
    .post('/api/auth/sign-up/email')
    .send({ name: `R ${randomUUID().slice(0, 12)}`, email, password: 'correct horse battery' })
    .expect(200);
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return { agent, userId: user.id };
}

let other: { userId: string };
beforeAll(async () => {
  other = await signedIn();
});

/** Routes made by these tests, deleted with their submissions afterwards. */
const testRoutes: string[] = [];

afterAll(async () => {
  await prisma.submission.deleteMany({ where: { routeId: { in: testRoutes } } });
  await prisma.route.deleteMany({ where: { id: { in: testRoutes } } });
  const where = { createdBy: { email: { endsWith: DOMAIN } } };
  await prisma.rankChange.deleteMany({ where: { OR: [{ rank: where }, { user: { email: { endsWith: DOMAIN } } }] } });
  await prisma.rank.deleteMany({ where });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.$disconnect();
  await pool.end();
});

const nearby = async (at: LngLat) =>
  NearbyRanksResponseSchema.parse((await request(app).get('/api/ranks/nearby').query({ at: formatLngLat(at) }).expect(200)).body)
    .ranks;

describe('GET /api/ranks/nearby', () => {
  it(`lists ranks within ${RANK_DUPLICATE_RADIUS_M} m, nearest first, measured in metres`, async () => {
    const at = freshSpot();
    const far = await insertTestRank(pool, { name: 'Far', location: north(at, 140), createdById: other.userId });
    const near = await insertTestRank(pool, { name: 'Near', location: north(at, 30), createdById: other.userId });
    await insertTestRank(pool, { name: 'Outside', location: north(at, 160), createdById: other.userId });

    const ranks = await nearby(at);
    expect(ranks.map((r) => r.rankId)).toEqual([near, far]);
    expect(ranks[0]!.distanceM).toBeCloseTo(30, 0);
    expect(ranks[1]!.distanceM).toBeCloseTo(140, 0);
    expect(ranks[0]).toMatchObject({ name: 'Near', location: north(at, 30).map((c) => Number(c.toFixed(6))) });
  });

  it('leaves out soft-deleted ranks', async () => {
    const at = freshSpot();
    await insertTestRank(pool, { name: 'Gone', location: at, createdById: other.userId, deletedAt: new Date() });
    expect(await nearby(at)).toEqual([]);
  });

  it('is never cached', async () => {
    const res = await request(app).get('/api/ranks/nearby').query({ at: formatLngLat(freshSpot()) }).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it.each([['missing', {}], ['malformed', { at: '28.9' }], ['swapped', { at: '-26.8,28.9' }]])(
    'rejects a %s position with 400',
    async (_label, query) => {
      await request(app).get('/api/ranks/nearby').query(query).expect(400);
    },
  );
});

describe('POST /api/ranks', () => {
  const post = (agent: ReturnType<typeof request.agent>, body: object) =>
    agent.post('/api/ranks').set('Origin', ORIGIN).send(body);

  it('creates a rank, which then appears on the map', async () => {
    const { agent } = await signedIn();
    const at = freshSpot();
    const res = await post(agent, { name: '  Mamelodi   Rank ', location: at }).expect(201);
    const rank = RankSchema.parse(res.body);
    expect(rank.name).toBe('Mamelodi Rank');

    const bbox = [at[0] - 0.01, at[1] - 0.01, at[0] + 0.01, at[1] + 0.01].join(',');
    const map = RanksResponseSchema.parse((await request(app).get('/api/ranks').query({ bbox }).expect(200)).body);
    expect(map.features.map((f) => f.properties)).toContainEqual({ rankId: rank.rankId, name: 'Mamelodi Rank' });
  });

  it(`asks for confirmation within ${RANK_DUPLICATE_RADIUS_M} m of a rank (rule 4), then allows the duplicate`, async () => {
    const { agent } = await signedIn();
    const at = freshSpot();
    const existing = await insertTestRank(pool, { name: 'Existing', location: at, createdById: other.userId });
    const body = { name: 'Duplicate', location: north(at, 100) };

    const conflict = RankNearbyErrorSchema.parse((await post(agent, body).expect(409)).body);
    expect(conflict.details.ranks).toMatchObject([{ rankId: existing, name: 'Existing' }]);
    expect(conflict.details.ranks[0]!.distanceM).toBeCloseTo(100, 0);

    await post(agent, { ...body, confirmDuplicate: true }).expect(201);
  });

  it(`needs no confirmation more than ${RANK_DUPLICATE_RADIUS_M} m away`, async () => {
    const { agent } = await signedIn();
    const at = freshSpot();
    await insertTestRank(pool, { name: 'Existing', location: at, createdById: other.userId });
    await post(agent, { name: 'Next door', location: north(at, 170) }).expect(201);
  });

  it('rejects anonymous requests with 401', async () => {
    await request(app).post('/api/ranks').set('Origin', ORIGIN).send({ name: 'Anon', location: freshSpot() }).expect(401);
  });

  it('refuses a request from another site, or without an Origin (CSRF)', async () => {
    const { agent } = await signedIn();
    const body = { name: 'Forged', location: freshSpot() };
    await agent.post('/api/ranks').set('Origin', 'https://evil.example').send(body).expect(403);
    await agent.post('/api/ranks').send(body).expect(403);
  });

  it.each([
    ['a short name', { name: 'ab', location: [28.9, -26.8] }],
    ['a name without letters', { name: '123', location: [28.9, -26.8] }],
    ['swapped coordinates', { name: 'Swapped', location: [-26.8, 28.9] }],
    ['no location', { name: 'Nowhere' }],
  ])('rejects %s with 400', async (_label, body) => {
    const { agent } = await signedIn();
    await post(agent, body).expect(400);
  });

  it('rejects a rank outside the covered region with 422', async () => {
    const { agent } = await signedIn();
    const res = await post(agent, { name: 'Cape Town Station', location: [18.4241, -33.9249] }).expect(422);
    expect(res.body).toMatchObject({ error: "This area isn't covered yet." });
  });

  it(`allows ${RANKS_PER_DAY} ranks per user per day, then 429`, async () => {
    const { agent, userId } = await signedIn();
    for (let i = 0; i < RANKS_PER_DAY; i++) {
      await insertTestRank(pool, { name: `Mine ${i}`, location: freshSpot(), createdById: userId });
    }
    await post(agent, { name: 'One too many', location: freshSpot() }).expect(429);
  });

  it('never returns an email', async () => {
    const { agent } = await signedIn();
    const at = freshSpot();
    const created = await post(agent, { name: 'Private', location: at }).expect(201);
    const conflict = await post(agent, { name: 'Private 2', location: at }).expect(409);
    const listed = await request(app).get('/api/ranks/nearby').query({ at: formatLngLat(at) }).expect(200);
    for (const res of [created, conflict, listed]) expect(JSON.stringify(res.body)).not.toContain('@');
  });
});

/** A route whose current submission starts at `rankId` (state and soft delete optional). */
async function routeFrom(rankId: string, at: LngLat, extra: { deletedAt?: Date } = {}) {
  const routeId = await insertTestRoute(pool);
  testRoutes.push(routeId);
  await insertTestSubmission(pool, {
    routeId,
    authorId: other.userId,
    origin: at,
    destination: north(at, 500),
    originRankId: rankId,
    deletedAt: extra.deletedAt ?? null,
  });
  return routeId;
}

describe('GET /api/ranks/:rankId', () => {
  it('returns the rank with how many routes use it', async () => {
    const at = freshSpot();
    const rankId = await insertTestRank(pool, { name: 'Detail', location: at, createdById: other.userId });
    const read = async () => RankDetailSchema.parse((await request(app).get(`/api/ranks/${rankId}`).expect(200)).body);

    expect(await read()).toMatchObject({ rankId, name: 'Detail', routeCount: 0 });
    await routeFrom(rankId, at);
    await routeFrom(rankId, at, { deletedAt: new Date() }); // soft-deleted: not counted
    expect((await read()).routeCount).toBe(1);
  });

  it('is 404 for a deleted or unknown rank, and 400 for a malformed id', async () => {
    const gone = await insertTestRank(pool, { name: 'Gone', location: freshSpot(), createdById: other.userId, deletedAt: new Date() });
    await request(app).get(`/api/ranks/${gone}`).expect(404);
    await request(app).get(`/api/ranks/${randomUUID()}`).expect(404);
    await request(app).get('/api/ranks/not-a-uuid').expect(400);
  });
});

describe('PATCH /api/ranks/:rankId (rename)', () => {
  const rename = (agent: ReturnType<typeof request.agent>, rankId: string, name: unknown) =>
    agent.patch(`/api/ranks/${rankId}`).set('Origin', ORIGIN).send({ name });

  it("lets any registered user rename someone else's rank, and logs it", async () => {
    const { agent, userId } = await signedIn();
    const rankId = await insertTestRank(pool, { name: 'Old Name', location: freshSpot(), createdById: other.userId });

    const res = await rename(agent, rankId, '  New   Name ').expect(200);
    expect(RankDetailSchema.parse(res.body)).toMatchObject({ rankId, name: 'New Name' });
    expect(JSON.stringify(res.body)).not.toContain('@');
    expect(await prisma.rankChange.findMany({ where: { rankId }, select: { userId: true, kind: true, oldName: true, newName: true } })).toEqual([
      { userId, kind: 'rename', oldName: 'Old Name', newName: 'New Name' },
    ]);
  });

  it('treats the same name as a no-op that is not logged', async () => {
    const { agent } = await signedIn();
    const rankId = await insertTestRank(pool, { name: 'Same Name', location: freshSpot(), createdById: other.userId });
    await rename(agent, rankId, 'Same Name').expect(200);
    expect(await prisma.rankChange.count({ where: { rankId } })).toBe(0);
  });

  it('rejects anonymous, cross-site, invalid and deleted-rank requests', async () => {
    const { agent } = await signedIn();
    const rankId = await insertTestRank(pool, { name: 'Guarded', location: freshSpot(), createdById: other.userId });
    const gone = await insertTestRank(pool, { name: 'Gone', location: freshSpot(), createdById: other.userId, deletedAt: new Date() });

    await request(app).patch(`/api/ranks/${rankId}`).set('Origin', ORIGIN).send({ name: 'Anon' }).expect(401);
    await agent.patch(`/api/ranks/${rankId}`).set('Origin', 'https://evil.example').send({ name: 'Forged' }).expect(403);
    await rename(agent, rankId, 'ab').expect(400);
    await rename(agent, gone, 'Back again').expect(404);
    expect((await prisma.rank.findUniqueOrThrow({ where: { id: rankId }, select: { name: true } })).name).toBe('Guarded');
  });
});

describe('DELETE /api/ranks/:rankId', () => {
  const remove = (agent: ReturnType<typeof request.agent>, rankId: string) =>
    agent.delete(`/api/ranks/${rankId}`).set('Origin', ORIGIN);

  it("soft-deletes someone else's rank, which leaves the map, and logs it", async () => {
    const { agent, userId } = await signedIn();
    const at = freshSpot();
    const rankId = await insertTestRank(pool, { name: 'Doomed', location: at, createdById: other.userId });

    await remove(agent, rankId).expect(204);
    await request(app).get(`/api/ranks/${rankId}`).expect(404);
    const bbox = [at[0] - 0.01, at[1] - 0.01, at[0] + 0.01, at[1] + 0.01].join(',');
    const map = RanksResponseSchema.parse((await request(app).get('/api/ranks').query({ bbox }).expect(200)).body);
    expect(map.features.map((f) => f.properties.rankId)).not.toContain(rankId);
    expect(await prisma.rank.findUniqueOrThrow({ where: { id: rankId }, select: { deletedAt: true } })).toMatchObject({
      deletedAt: expect.any(Date) as Date,
    });
    expect(await prisma.rankChange.findMany({ where: { rankId }, select: { userId: true, kind: true, oldName: true, newName: true } })).toEqual([
      { userId, kind: 'delete', oldName: 'Doomed', newName: null },
    ]);
    await remove(agent, rankId).expect(404);
  });

  it('refuses to delete a rank a route uses (rule 4), but it can still be renamed', async () => {
    const { agent } = await signedIn();
    const at = freshSpot();
    const rankId = await insertTestRank(pool, { name: 'In Use', location: at, createdById: other.userId });
    await routeFrom(rankId, at);

    const res = await remove(agent, rankId).expect(409);
    expect(res.body).toMatchObject({ error: "Used by 1 route, so it can't be deleted.", details: { routeCount: 1 } });
    expect(await prisma.rankChange.count({ where: { rankId } })).toBe(0);
    await agent.patch(`/api/ranks/${rankId}`).set('Origin', ORIGIN).send({ name: 'Still In Use' }).expect(200);
  });

  it('rejects anonymous and cross-site requests', async () => {
    const { agent } = await signedIn();
    const rankId = await insertTestRank(pool, { name: 'Guarded', location: freshSpot(), createdById: other.userId });
    await request(app).delete(`/api/ranks/${rankId}`).set('Origin', ORIGIN).expect(401);
    await agent.delete(`/api/ranks/${rankId}`).set('Origin', 'https://evil.example').expect(403);
    await request(app).get(`/api/ranks/${rankId}`).expect(200);
  });
});

describe('rank change limit (§9)', () => {
  it(`allows ${RANK_CHANGES_PER_DAY} renames and deletes a day, then 429`, async () => {
    const { agent } = await signedIn();
    const ids = await Promise.all(
      Array.from({ length: RANK_CHANGES_PER_DAY + 2 }, (_, i) =>
        insertTestRank(pool, { name: `Limit ${i}`, location: freshSpot(), createdById: other.userId }),
      ),
    );
    for (let i = 0; i < RANK_CHANGES_PER_DAY - 1; i++) {
      await agent.patch(`/api/ranks/${ids[i]}`).set('Origin', ORIGIN).send({ name: `Renamed ${i}` }).expect(200);
    }
    await agent.delete(`/api/ranks/${ids[RANK_CHANGES_PER_DAY - 1]}`).set('Origin', ORIGIN).expect(204);

    const renamed = await agent.patch(`/api/ranks/${ids[RANK_CHANGES_PER_DAY]}`).set('Origin', ORIGIN).send({ name: 'One too many' });
    expect(renamed.status).toBe(429);
    await agent.delete(`/api/ranks/${ids[RANK_CHANGES_PER_DAY + 1]}`).set('Origin', ORIGIN).expect(429);
  });
});
