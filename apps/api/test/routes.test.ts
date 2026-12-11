// POST /api/routes: saving a new route (spec §7.1.9, rules 1 and 9–14, §9 daily limit).
// Every place used here lies in the Johannesburg CBD (CI road fixture and Gauteng import).
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { CreatedRouteSchema, RoutesResponseSchema, SUBMISSIONS_PER_DAY, type CreateRoute, type LngLat } from '@taxi/shared';
import { deleteRoutes } from '../src/geo/seed.ts';
import { distanceM, insertTestRank, insertTestRoute, insertTestSubmission } from '../src/geo/testing.ts';
import { testApp } from './helpers.ts';

const { pool, prisma, auth, app } = testApp();
const ORIGIN = new URL(auth.options.baseURL).origin;
const DOMAIN = '@routes-test.invalid';

/** Three dots eastbound along Albertina Sisulu Road (one-way), about 250 m in all. */
const WEST: LngLat = [28.0435, -26.20455];
const MIDDLE: LngLat = [28.0448, -26.2044];
const EAST: LngLat = [28.046, -26.20424];
/** The M2 motorway, eastbound only. */
const M2_WEST: LngLat = [28.02137, -26.213183];
const M2_EAST: LngLat = [28.026869, -26.2124];

const created: string[] = [];

afterAll(async () => {
  await deleteRoutes(pool, created);
  const author = { author: { email: { endsWith: DOMAIN } } };
  const routes = await prisma.submission.findMany({ where: author, select: { routeId: true } });
  await deleteRoutes(pool, routes.map((r) => r.routeId));
  await prisma.rank.deleteMany({ where: { createdBy: { email: { endsWith: DOMAIN } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.$disconnect();
  await pool.end();
});

async function signedIn() {
  const agent = request.agent(app);
  const email = `${randomUUID()}${DOMAIN}`;
  await agent
    .post('/api/auth/sign-up/email')
    .send({ name: `S ${randomUUID().slice(0, 12)}`, email, password: 'correct horse battery' })
    .expect(200);
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return { agent, userId: user.id };
}

const post = (agent: ReturnType<typeof request.agent>, body: CreateRoute) =>
  agent.post('/api/routes').set('Origin', ORIGIN).send(body);

async function save(agent: ReturnType<typeof request.agent>, body: CreateRoute) {
  const res = await post(agent, body).expect(201);
  const ids = CreatedRouteSchema.parse(res.body);
  created.push(ids.routeId);
  return ids;
}

/** The stored submission, with its geometry as [lng, lat] arrays (read through the test helpers' SQL). */
async function stored(submissionId: string) {
  const { rows } = await pool.query<{
    origin: LngLat;
    destination: LngLat;
    path: LngLat[];
    dots: LngLat[];
    state: string;
    origin_rank_id: string | null;
    destination_rank_id: string | null;
    origin_label: string | null;
    destination_label: string | null;
    origin_street: string | null;
    destination_street: string | null;
    nickname: string | null;
    operating_start: string | null;
    operating_end: string | null;
    operating_note: string | null;
    fare_cents: number | null;
    fare_reported_at: Date | null;
    current: boolean;
  }>(
    `SELECT ST_AsGeoJSON(s.origin)::json -> 'coordinates' AS origin,
            ST_AsGeoJSON(s.destination)::json -> 'coordinates' AS destination,
            ST_AsGeoJSON(s.geometry)::json -> 'coordinates' AS path,
            ST_AsGeoJSON(s.dots)::json -> 'coordinates' AS dots,
            s.state, s.origin_rank_id, s.destination_rank_id, s.origin_label, s.destination_label,
            s.origin_street, s.destination_street, s.nickname, s.operating_start::text, s.operating_end::text, s.operating_note,
            s.fare_cents, s.fare_reported_at, r.current_submission_id = s.id AS current
     FROM submission s JOIN route r ON r.id = s.route_id WHERE s.id = $1`,
    [submissionId],
  );
  return rows[0]!;
}

describe('POST /api/routes', () => {
  it('refuses anonymous requests', async () => {
    await request(app).post('/api/routes').set('Origin', ORIGIN).send({ points: [{ at: WEST }, { at: EAST }] }).expect(401);
  });

  it('saves a roadside-to-roadside route with its details, computing the path on the server', async () => {
    const { agent } = await signedIn();
    const { routeId, submissionId } = await save(agent, {
      points: [{ at: WEST }, { at: MIDDLE }, { at: EAST }],
      originLabel: 'Corner of Albertina Sisulu',
      nickname: 'via Albertina Sisulu',
      operatingStart: '22:00',
      operatingEnd: '04:30',
      operatingNote: 'weekdays only',
      fareCents: 1800,
    });
    const s = await stored(submissionId);
    expect(s).toMatchObject({
      state: 'current',
      current: true,
      origin_rank_id: null,
      destination_rank_id: null,
      origin_label: 'Corner of Albertina Sisulu',
      destination_label: null,
      // §4: each roadside end keeps its nearest named street, for the default label and search.
      origin_street: 'Albertina Sisulu Road',
      destination_street: 'Albertina Sisulu Road',
      nickname: 'via Albertina Sisulu',
      operating_start: '22:00:00', // overnight, not clamped (rule 12)
      operating_end: '04:30:00',
      operating_note: 'weekdays only',
      fare_cents: 1800,
    });
    expect(s.fare_reported_at).toBeInstanceOf(Date); // rule 13
    // Rule 9: the path runs from the snapped first dot to the snapped last dot.
    expect(s.path[0]).toEqual(s.origin);
    expect(s.path.at(-1)).toEqual(s.destination);
    expect(await distanceM(pool, s.origin, WEST)).toBeLessThan(20);
    expect(await distanceM(pool, s.destination, EAST)).toBeLessThan(20);
    expect(s.dots).toEqual([MIDDLE]);

    // It is on the map straight away.
    const map = await request(app).get('/api/routes').query({ bbox: '28.04,-26.21,28.05,-26.2' }).expect(200);
    expect(RoutesResponseSchema.parse(map.body).features.map((f) => f.properties.routeId)).toContain(routeId);
  });

  it('stores no fare date without a fare', async () => {
    const { agent } = await signedIn();
    const { submissionId } = await save(agent, { points: [{ at: WEST }, { at: EAST }] });
    expect(await stored(submissionId)).toMatchObject({ fare_cents: null, fare_reported_at: null, nickname: null });
  });

  it('ignores geometry sent by the client (rule 10)', async () => {
    const { agent } = await signedIn();
    const body = { points: [{ at: WEST }, { at: EAST }], geometry: { type: 'LineString', coordinates: [[28, -26], [29, -25]] } };
    const { submissionId } = await save(agent, body);
    const s = await stored(submissionId);
    expect(await distanceM(pool, s.origin, WEST)).toBeLessThan(20);
  });

  it('starts and ends at ranks tapped as the first and last dots, at the rank itself', async () => {
    const { agent, userId } = await signedIn();
    const from = await insertTestRank(pool, { name: 'West rank', location: WEST, createdById: userId });
    const to = await insertTestRank(pool, { name: 'East rank', location: EAST, createdById: userId });
    // The client's positions for rank dots are ignored: the rank's location is used.
    const { submissionId } = await save(agent, {
      points: [{ at: [28.1, -26.1], rankId: from }, { at: MIDDLE }, { at: [28.1, -26.1], rankId: to }],
      destinationLabel: undefined,
    });
    const s = await stored(submissionId);
    expect(s).toMatchObject({ origin_rank_id: from, destination_rank_id: to, origin_label: null, origin_street: null, destination_street: null });
    expect(await distanceM(pool, s.origin, WEST)).toBeLessThan(20);
  });

  it('treats a rank tapped in the middle as an ordinary dot', async () => {
    const { agent, userId } = await signedIn();
    const mid = await insertTestRank(pool, { name: 'Middle rank', location: MIDDLE, createdById: userId });
    const { submissionId } = await save(agent, { points: [{ at: WEST }, { at: MIDDLE, rankId: mid }, { at: EAST }] });
    expect(await stored(submissionId)).toMatchObject({ origin_rank_id: null, destination_rank_id: null, dots: [MIDDLE] });
  });

  it('refuses a rank that is gone', async () => {
    const { agent, userId } = await signedIn();
    const gone = await insertTestRank(pool, { name: 'Gone rank', location: WEST, createdById: userId, deletedAt: new Date() });
    const res = await post(agent, { points: [{ at: WEST, rankId: gone }, { at: EAST }] }).expect(422);
    expect((res.body as { error: string }).error).toMatch(/no longer on the map/);
  });

  it('refuses the same rank at both ends (rule 1)', async () => {
    const { agent, userId } = await signedIn();
    const rank = await insertTestRank(pool, { name: 'Loop rank', location: WEST, createdById: userId });
    const res = await post(agent, { points: [{ at: WEST, rankId: rank }, { at: EAST }, { at: WEST, rankId: rank }] }).expect(422);
    expect((res.body as { error: string }).error).toMatch(/50 m|same rank/);
  });

  it('refuses ends closer than 50 m (rule 1)', async () => {
    const { agent } = await signedIn();
    const res = await post(agent, { points: [{ at: WEST }, { at: [28.0438, -26.20452] }] }).expect(422);
    expect(res.body).toMatchObject({ error: 'The start and the end must be at least 50 m apart.' });
  });

  it('refuses a route with a no-path leg, naming the legs (rule 10)', async () => {
    const { agent } = await signedIn();
    const res = await post(agent, { points: [{ at: M2_EAST }, { at: M2_WEST }] }).expect(422);
    expect(res.body).toMatchObject({ details: { legs: [{ status: 'no_path' }] } });
  });

  it('refuses dots outside the covered region (§7.3.8)', async () => {
    const { agent } = await signedIn();
    const res = await post(agent, { points: [{ at: WEST }, { at: [18.42, -33.92] }] }).expect(422);
    expect(res.body).toMatchObject({ error: "This area isn't covered yet." });
  });

  it('rejects bad input (fare range, labels on rank ends, times)', async () => {
    const { agent } = await signedIn();
    const points = [{ at: WEST }, { at: EAST }];
    await post(agent, { points, fareCents: 0 }).expect(400);
    await post(agent, { points, fareCents: 50_001 }).expect(400);
    await post(agent, { points, operatingStart: '25:00' }).expect(400);
    await post(agent, { points: [{ at: WEST, rankId: randomUUID() }, { at: EAST }], originLabel: 'X' }).expect(400);
  });

  it(`allows ${SUBMISSIONS_PER_DAY} submissions a day (§9)`, async () => {
    const { agent, userId } = await signedIn();
    const routeId = await insertTestRoute(pool);
    created.push(routeId);
    for (let i = 0; i < SUBMISSIONS_PER_DAY; i++) {
      await insertTestSubmission(pool, { routeId, authorId: userId, state: 'pending' });
    }
    const res = await post(agent, { points: [{ at: WEST }, { at: EAST }] }).expect(429);
    expect((res.body as { error: string }).error).toMatch(/up to 10 routes and route updates a day/);
  });

  it('refuses requests from other origins (CSRF)', async () => {
    const { agent } = await signedIn();
    await agent.post('/api/routes').set('Origin', 'https://evil.example').send({ points: [{ at: WEST }, { at: EAST }] }).expect(403);
  });
});
