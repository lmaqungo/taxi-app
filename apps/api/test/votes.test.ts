// Voting and status (spec §5 rules 8 and 15–17, Status, §9 daily limit): PUT and DELETE
// /api/submissions/:id/vote, the caller's votes in the drawer, and status on the map.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import {
  RouteDetailSchema,
  RoutesResponseSchema,
  SubmissionResponseSchema,
  VOTES_PER_DAY,
  VoteResultSchema,
  type Bbox,
  type LngLat,
} from '@taxi/shared';
import { deleteRoutes } from '../src/geo/seed.ts';
import { insertTestRoute, insertTestSubmission } from '../src/geo/testing.ts';
import { testApp } from './helpers.ts';

const { pool, prisma, auth, app } = testApp();
const ORIGIN = new URL(auth.options.baseURL).origin;
const DOMAIN = '@votes-test.invalid';

// A box in the Karoo, far from the seed data and other tests.
const BOX: Bbox = [23.0, -32.0, 23.1, -31.9];
const A: LngLat = [23.02, -31.98];
const B: LngLat = [23.05, -31.95];

const routes: string[] = [];

afterAll(async () => {
  await deleteRoutes(pool, routes);
  await prisma.vote.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.$disconnect();
  await pool.end();
});

type Agent = ReturnType<typeof request.agent>;

async function signedIn(): Promise<{ agent: Agent; userId: string }> {
  const agent = request.agent(app);
  const email = `${randomUUID()}${DOMAIN}`;
  await agent
    .post('/api/auth/sign-up/email')
    .send({ name: `V ${randomUUID().slice(0, 12)}`, email, password: 'correct horse battery' })
    .expect(200);
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  return { agent, userId: user.id };
}

/** A route by `authorId` with one current submission (and its id). */
async function route(authorId: string) {
  const routeId = await insertTestRoute(pool);
  routes.push(routeId);
  const submissionId = await insertTestSubmission(pool, { routeId, authorId, origin: A, destination: B });
  await pool.query('UPDATE route SET current_submission_id = $2 WHERE id = $1', [routeId, submissionId]);
  return { routeId, submissionId };
}

const vote = (agent: Agent, submissionId: string, value: number) =>
  agent.put(`/api/submissions/${submissionId}/vote`).set('Origin', ORIGIN).send({ value });
const withdraw = (agent: Agent, submissionId: string) =>
  agent.delete(`/api/submissions/${submissionId}/vote`).set('Origin', ORIGIN);

async function statusOnMap(routeId: string) {
  const res = await request(app).get(`/api/routes?bbox=${BOX.join(',')}`).expect(200);
  return RoutesResponseSchema.parse(res.body).features.find((f) => f.properties.routeId === routeId)?.properties.status;
}

describe('PUT and DELETE /api/submissions/:id/vote (rule 15)', () => {
  it('casts, changes and withdraws one vote per user', async () => {
    const author = await signedIn();
    const voter = await signedIn();
    const { submissionId } = await route(author.userId);

    expect(VoteResultSchema.parse((await vote(voter.agent, submissionId, 1).expect(200)).body)).toEqual({
      net: 1,
      roundScore: null,
      myVote: 1,
    });
    expect((await vote(voter.agent, submissionId, -1).expect(200)).body).toEqual({ net: -1, roundScore: null, myVote: -1 });
    expect(await prisma.vote.count({ where: { submissionId } })).toBe(1);
    expect((await withdraw(voter.agent, submissionId).expect(200)).body).toEqual({ net: 0, roundScore: null, myVote: null });
    expect(await prisma.vote.count({ where: { submissionId } })).toBe(0);
    await withdraw(voter.agent, submissionId).expect(200); // withdrawing twice is fine
  });

  it("refuses a vote on the voter's own submission (rule 16)", async () => {
    const author = await signedIn();
    const { submissionId } = await route(author.userId);
    const res = await vote(author.agent, submissionId, 1).expect(403);
    expect(res.body).toMatchObject({ error: "You can't vote on your own route." });
  });

  it('refuses version-history (rule 8), deleted (rule 17) and unknown submissions', async () => {
    const author = await signedIn();
    const voter = await signedIn();
    const { routeId } = await route(author.userId);
    const history = await insertTestSubmission(pool, { routeId, authorId: author.userId, state: 'history', replacedAt: new Date() });
    const deleted = await insertTestSubmission(pool, { routeId, authorId: author.userId, state: 'pending', deletedAt: new Date() });
    await vote(voter.agent, history, 1).expect(409);
    await vote(voter.agent, deleted, 1).expect(404);
    await vote(voter.agent, randomUUID(), 1).expect(404);
  });

  it('validates input, needs a session and refuses other origins', async () => {
    const author = await signedIn();
    const voter = await signedIn();
    const { submissionId } = await route(author.userId);
    await vote(voter.agent, submissionId, 0).expect(400);
    await vote(voter.agent, submissionId, 2).expect(400);
    await vote(voter.agent, 'nope', 1).expect(400);
    await request(app).put(`/api/submissions/${submissionId}/vote`).set('Origin', ORIGIN).send({ value: 1 }).expect(401);
    await voter.agent.put(`/api/submissions/${submissionId}/vote`).set('Origin', 'https://evil.example').send({ value: 1 }).expect(403);
  });

  it(`allows ${VOTES_PER_DAY} votes a day (§9)`, async () => {
    const author = await signedIn();
    const voter = await signedIn();
    const { routeId, submissionId } = await route(author.userId);
    const others: string[] = [];
    for (let i = 0; i < VOTES_PER_DAY; i++) {
      others.push(await insertTestSubmission(pool, { routeId, authorId: author.userId, state: 'history', replacedAt: new Date() }));
    }
    await pool.query(
      `INSERT INTO vote (user_id, submission_id, value, updated_at) SELECT $1, unnest($2::uuid[]), 1, now()`,
      [voter.userId, others],
    );
    const res = await vote(voter.agent, submissionId, 1).expect(429);
    expect(res.body).toMatchObject({ error: `You can vote up to ${VOTES_PER_DAY} times a day. Try again tomorrow.` });
    await withdraw(voter.agent, submissionId).expect(200); // withdrawing is never limited
  });
});

describe('votes in the drawer (§6)', () => {
  it("shows the caller's vote and whether it is theirs, and never an email", async () => {
    const author = await signedIn();
    const voter = await signedIn();
    const { routeId, submissionId } = await route(author.userId);
    await vote(voter.agent, submissionId, -1).expect(200);

    const asVoter = RouteDetailSchema.parse((await voter.agent.get(`/api/routes/${routeId}`).expect(200)).body);
    expect(asVoter.current).toMatchObject({ submissionId, net: -1, myVote: -1, mine: false });
    const asAuthor = RouteDetailSchema.parse((await author.agent.get(`/api/routes/${routeId}`).expect(200)).body);
    expect(asAuthor.current).toMatchObject({ net: -1, myVote: null, mine: true });
    const anonymous = await request(app).get(`/api/routes/${routeId}`).expect(200);
    expect(RouteDetailSchema.parse(anonymous.body).current).toMatchObject({ myVote: null, mine: false });
    expect(JSON.stringify(anonymous.body)).not.toMatch(/@/);
  });

  it('serves a version-history submission for preview, but not a deleted one', async () => {
    const author = await signedIn();
    const { routeId } = await route(author.userId);
    const history = await insertTestSubmission(pool, { routeId, authorId: author.userId, state: 'history', replacedAt: new Date() });
    const deleted = await insertTestSubmission(pool, { routeId, authorId: author.userId, state: 'pending', deletedAt: new Date() });
    const res = await request(app).get(`/api/submissions/${history}`).expect(200);
    expect(SubmissionResponseSchema.parse(res.body)).toMatchObject({ submissionId: history, routeId, state: 'history' });
    await request(app).get(`/api/submissions/${deleted}`).expect(404);
  });
});

describe('status (§5 [S])', () => {
  it('is new below a net score of 3 and confirmed from 3, on the map and in the drawer', async () => {
    const author = await signedIn();
    const voters = await Promise.all([signedIn(), signedIn(), signedIn(), signedIn()]);
    const { routeId, submissionId } = await route(author.userId);

    for (const v of voters.slice(0, 2)) await vote(v.agent, submissionId, 1).expect(200);
    expect(await statusOnMap(routeId)).toBe('new');
    await vote(voters[2].agent, submissionId, 1).expect(200);
    expect(await statusOnMap(routeId)).toBe('confirmed');
    expect(RouteDetailSchema.parse((await request(app).get(`/api/routes/${routeId}`)).body).status).toBe('confirmed');
    await vote(voters[3].agent, submissionId, -1).expect(200);
    expect(await statusOnMap(routeId)).toBe('new');
  });

  it('ignores the votes of soft-deleted and version-history submissions (rule 17)', async () => {
    const author = await signedIn();
    const voters = await Promise.all([signedIn(), signedIn(), signedIn()]);
    const { routeId } = await route(author.userId);
    const history = await insertTestSubmission(pool, { routeId, authorId: author.userId, state: 'history', replacedAt: new Date() });
    // A round with one deleted update: 3 round votes on each would make it contested.
    const deleted = await insertTestSubmission(pool, { routeId, authorId: author.userId, state: 'pending', deletedAt: new Date() });
    const started = new Date(Date.now() - 60_000);
    await pool.query('UPDATE route SET round_started_at = $2, round_ends_at = $3 WHERE id = $1', [
      routeId,
      started,
      new Date(started.getTime() + 14 * 86_400_000),
    ]);
    const current = (await prisma.route.findUniqueOrThrow({ where: { id: routeId } })).currentSubmissionId!;
    for (const v of voters) {
      for (const id of [history, deleted, current]) {
        await pool.query(`INSERT INTO vote (user_id, submission_id, value, updated_at) VALUES ($1, $2, 1, now())`, [v.userId, id]);
      }
    }
    const detail = RouteDetailSchema.parse((await request(app).get(`/api/routes/${routeId}`)).body);
    expect(detail.status).toBe('confirmed'); // not contested: the deleted update doesn't count
    expect(detail.current.net).toBe(3);
    expect(detail.pending).toEqual([]);
    expect(await statusOnMap(routeId)).toBe('confirmed');
  });
});
