// Route updates and review rounds (spec §7.4, rules 5–7): POST /api/routes/:id/updates, round
// scores, closing a round on time with the right winner, the version history, and closing a
// due round when its route is read. Rounds are closed with an injected clock.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CreatedRouteSchema,
  CreatedUpdateSchema,
  REVIEW_ROUND_DAYS,
  RouteDetailSchema,
  type CreateRoute,
  type LngLat,
} from '@taxi/shared';
import { closeDueRounds } from '../src/geo/rounds.ts';
import { routeById } from '../src/geo/routes.ts';
import { deleteRoutes } from '../src/geo/seed.ts';
import { insertTestRoute, insertTestSubmission } from '../src/geo/testing.ts';
import { setVote } from '../src/geo/votes.ts';
import { testApp } from './helpers.ts';

const { pool, prisma, auth, app } = testApp();
const ORIGIN = new URL(auth.options.baseURL).origin;
const DOMAIN = '@rounds-test.invalid';
const DAY = 86_400_000;

/** Three dots eastbound along Albertina Sisulu Road (one-way), in the CI road fixture too. */
const WEST: LngLat = [28.0435, -26.20455];
const MIDDLE: LngLat = [28.0448, -26.2044];
const EAST: LngLat = [28.046, -26.20424];

const routes: string[] = [];
/** Users made directly (no session): authors and voters for the clock-controlled tests. */
const people = Array.from({ length: 6 }, (_, i) => ({
  id: `test-${randomUUID()}`,
  name: `Round ${i} ${randomUUID().slice(0, 8)}`,
  email: `${randomUUID()}${DOMAIN}`,
}));
const [alice, bob, ...voters] = people as [(typeof people)[0], (typeof people)[0], ...(typeof people)[0][]];

beforeAll(async () => {
  await prisma.user.createMany({ data: people });
});

afterAll(async () => {
  const touched = await prisma.submission.findMany({ where: { author: { email: { endsWith: DOMAIN } } }, select: { routeId: true } });
  await deleteRoutes(pool, [...routes, ...touched.map((r) => r.routeId)]);
  await prisma.vote.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.$disconnect();
  await pool.end();
});

/**
 * A route by alice with a round opened at `started` and the given pending updates (by bob),
 * as the api would leave it. Returns the ids.
 */
async function routeInRound(started: Date, updates = 1) {
  const routeId = await insertTestRoute(pool);
  routes.push(routeId);
  const current = await insertTestSubmission(pool, { routeId, authorId: alice.id, createdAt: new Date(started.getTime() - 30 * DAY) });
  const pending: string[] = [];
  for (let i = 0; i < updates; i++) {
    pending.push(await insertTestSubmission(pool, { routeId, authorId: bob.id, state: 'pending', createdAt: started }));
  }
  await pool.query('UPDATE route SET current_submission_id = $2, round_started_at = $3, round_ends_at = $4 WHERE id = $1', [
    routeId,
    current,
    started,
    new Date(started.getTime() + REVIEW_ROUND_DAYS * DAY),
  ]);
  return { routeId, current, pending };
}

/** Votes on `submissionId`, one per voter, each cast at `at`. */
async function votes(submissionId: string, values: number[], at: Date) {
  for (const [i, value] of values.entries()) {
    await pool.query('INSERT INTO vote (user_id, submission_id, value, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)', [
      voters[i]!.id,
      submissionId,
      value,
      at,
    ]);
  }
}

async function states(routeId: string) {
  const route = await prisma.route.findUniqueOrThrow({ where: { id: routeId } });
  const submissions = await prisma.submission.findMany({
    where: { routeId },
    select: { id: true, state: true, replacedAt: true, deletedAt: true },
  });
  return { route, byId: new Map(submissions.map((s) => [s.id, s])) };
}

describe('closing a review round (rule 7)', () => {
  // Rounds here start a little in the past and end 14 days later, so the api's own clock
  // (the reads in other tests) never closes them; the tests close them with an injected `now`.
  const started = new Date(Date.now() - DAY);
  const due = new Date(started.getTime() + REVIEW_ROUND_DAYS * DAY);

  it('stays open until round_ends_at, then the update with the higher round score wins', async () => {
    const { routeId, current, pending } = await routeInRound(started);
    const update = pending[0]!;
    // Rule 7: votes from before the round don't count, so the current version's head start is gone.
    await votes(current, [1, 1, 1, 1], new Date(started.getTime() - DAY));
    await votes(update, [1, 1], new Date(started.getTime() + DAY));

    expect(await closeDueRounds(pool, new Date(due.getTime() - 1), routeId)).toBe(0);
    expect((await states(routeId)).route.roundEndsAt).toEqual(due);

    expect(await closeDueRounds(pool, due, routeId)).toBe(1);
    const { route, byId } = await states(routeId);
    expect(route).toMatchObject({ currentSubmissionId: update, roundStartedAt: null, roundEndsAt: null });
    expect(byId.get(update)).toMatchObject({ state: 'current', deletedAt: null });
    expect(byId.get(current)).toMatchObject({ state: 'history', replacedAt: due, deletedAt: null });
    // Rule 5: exactly one current submission.
    expect([...byId.values()].filter((s) => s.state === 'current')).toHaveLength(1);
    // Closing again does nothing.
    expect(await closeDueRounds(pool, due, routeId)).toBe(0);

    // The version history lists the replaced version, and "updated" is when the round closed (§8).
    const detail = RouteDetailSchema.parse(await routeById(pool, routeId, null));
    expect(detail.current.submissionId).toBe(update);
    expect(detail.history).toHaveLength(1);
    expect(detail.history[0]).toMatchObject({ submissionId: current, authorName: alice.name, replacedAt: due.toISOString() });
    expect(detail.updatedAt).toBe(due.toISOString());
    expect(detail.round).toBeNull();
  });

  it('keeps the current submission on a tie, and soft-deletes the losing update', async () => {
    const { routeId, current, pending } = await routeInRound(started);
    const inRound = new Date(started.getTime() + DAY);
    await votes(current, [1, 1], inRound);
    await votes(pending[0]!, [1, 1, 1, -1], inRound);
    await closeDueRounds(pool, due, routeId);
    const { route, byId } = await states(routeId);
    expect(route.currentSubmissionId).toBe(current);
    expect(byId.get(current)).toMatchObject({ state: 'current', replacedAt: null });
    expect(byId.get(pending[0]!)).toMatchObject({ state: 'pending', deletedAt: due });
    expect((await routeById(pool, routeId, null))?.pending).toEqual([]);
  });

  it('keeps the current submission when nobody voted in the round', async () => {
    const { routeId, current, pending } = await routeInRound(started);
    await votes(pending[0]!, [1, 1], new Date(started.getTime() - 1)); // before the round: not counted
    await closeDueRounds(pool, due, routeId);
    expect((await states(routeId)).route.currentSubmissionId).toBe(current);
  });

  it('picks the best of several updates and removes the others', async () => {
    const { routeId, current, pending } = await routeInRound(started, 2);
    const [weak, strong] = pending as [string, string];
    const inRound = new Date(started.getTime() + DAY);
    await votes(current, [1], inRound);
    await votes(weak, [1, 1], inRound);
    await votes(strong, [1, 1, 1], inRound);
    await closeDueRounds(pool, due, routeId);
    const { byId } = await states(routeId);
    expect(byId.get(strong)?.state).toBe('current');
    expect(byId.get(current)?.state).toBe('history');
    expect(byId.get(weak)).toMatchObject({ state: 'pending', deletedAt: due });
  });

  it('counts a vote cast before the round once it is cast again in the round', async () => {
    const { routeId, current, pending } = await routeInRound(started);
    const voter = voters[0]!.id;
    await votes(current, [1], new Date(started.getTime() - DAY));
    let detail = RouteDetailSchema.parse(await routeById(pool, routeId, voter));
    expect(detail.current).toMatchObject({ net: 1, roundScore: 0, myVote: 1 });

    const client = await pool.connect();
    try {
      const outcome = await setVote(client, { userId: voter, submissionId: current, value: 1, now: new Date(started.getTime() + DAY) });
      expect(outcome).toEqual({ kind: 'done', result: { net: 1, roundScore: 1, myVote: 1 } });
    } finally {
      client.release();
    }
    detail = RouteDetailSchema.parse(await routeById(pool, routeId, voter));
    expect(detail.current.roundScore).toBe(1);
    expect(detail.pending[0]).toMatchObject({ submissionId: pending[0], roundScore: 0, authorName: bob.name });
    await closeDueRounds(pool, due, routeId);
    expect((await states(routeId)).route.currentSubmissionId).toBe(current);
  });

  it('is contested while the top two round scores are both at least 3 and within 2 (§5)', async () => {
    const { routeId, current, pending } = await routeInRound(started);
    const inRound = new Date(started.getTime() + DAY);
    await votes(current, [1, 1, 1], inRound);
    await votes(pending[0]!, [1, 1, 1, 1], inRound);
    const detail = RouteDetailSchema.parse(await routeById(pool, routeId, null));
    expect(detail.status).toBe('contested');
    expect(detail.round).toEqual({ startedAt: started.toISOString(), endsAt: due.toISOString() });
    expect(detail.pending.map((p) => p.roundScore)).toEqual([4]);
  });
});

describe('closing on read (§7.4.7)', () => {
  it('closes a due round when the route is read', async () => {
    const started = new Date(Date.now() - (REVIEW_ROUND_DAYS + 1) * DAY);
    const { routeId, pending } = await routeInRound(started);
    await votes(pending[0]!, [1], new Date(started.getTime() + DAY));
    const res = await request(app).get(`/api/routes/${routeId}`).expect(200);
    const detail = RouteDetailSchema.parse(res.body);
    expect(detail.current.submissionId).toBe(pending[0]);
    expect(detail.round).toBeNull();
    expect(detail.history).toHaveLength(1);
  });
});

describe('POST /api/routes/:routeId/updates (§7.4, rule 6)', () => {
  type Agent = ReturnType<typeof request.agent>;

  async function signedIn(): Promise<Agent> {
    const agent = request.agent(app);
    await agent
      .post('/api/auth/sign-up/email')
      .send({ name: `U ${randomUUID().slice(0, 12)}`, email: `${randomUUID()}${DOMAIN}`, password: 'correct horse battery' })
      .expect(200);
    return agent;
  }

  const body = (fareCents?: number): CreateRoute => ({
    points: [{ at: WEST }, { at: MIDDLE }, { at: EAST }],
    ...(fareCents === undefined ? {} : { fareCents }),
  });

  async function newRoute(agent: Agent, fareCents: number) {
    const res = await agent.post('/api/routes').set('Origin', ORIGIN).send(body(fareCents)).expect(201);
    const { routeId } = CreatedRouteSchema.parse(res.body);
    routes.push(routeId);
    return routeId;
  }

  const suggest = (agent: Agent, routeId: string, b: CreateRoute) =>
    agent.post(`/api/routes/${routeId}/updates`).set('Origin', ORIGIN).send(b);

  it('adds a pending update that opens a round; a second update joins it', async () => {
    const owner = await signedIn();
    const other = await signedIn();
    const routeId = await newRoute(owner, 1800);

    const before = Date.now();
    const first = CreatedUpdateSchema.parse((await suggest(other, routeId, body(2000)).expect(201)).body);
    const endsAt = Date.parse(first.roundEndsAt);
    expect(endsAt - before).toBeGreaterThanOrEqual(REVIEW_ROUND_DAYS * DAY);
    expect(endsAt - Date.now()).toBeLessThanOrEqual(REVIEW_ROUND_DAYS * DAY);

    const second = CreatedUpdateSchema.parse((await suggest(owner, routeId, body()).expect(201)).body);
    expect(second.roundEndsAt).toBe(first.roundEndsAt);

    const detail = RouteDetailSchema.parse((await other.get(`/api/routes/${routeId}`).expect(200)).body);
    expect(detail.round?.endsAt).toBe(first.roundEndsAt);
    expect(detail.pending.map((p) => p.submissionId)).toEqual([first.submissionId, second.submissionId]);
    expect(detail.pending.map((p) => [p.state, p.roundScore, p.mine])).toEqual([
      ['pending', 0, true],
      ['pending', 0, false],
    ]);
    // The map still shows the current version (rule 5).
    expect(detail.current.fareCents).toBe(1800);
  });

  it('keeps the fare date when the fare is unchanged, and dates a changed fare now (rule 13)', async () => {
    const owner = await signedIn();
    const routeId = await newRoute(owner, 1800);
    const reported = new Date('2026-03-01T10:00:00Z');
    await prisma.submission.updateMany({ where: { routeId }, data: { fareReportedAt: reported } });

    const same = CreatedUpdateSchema.parse((await suggest(owner, routeId, body(1800)).expect(201)).body);
    const changed = CreatedUpdateSchema.parse((await suggest(owner, routeId, body(2000)).expect(201)).body);
    const rows = await prisma.submission.findMany({
      where: { id: { in: [same.submissionId, changed.submissionId] } },
      select: { id: true, fareReportedAt: true },
    });
    const date = new Map(rows.map((r) => [r.id, r.fareReportedAt]));
    expect(date.get(same.submissionId)).toEqual(reported);
    expect(date.get(changed.submissionId)!.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it('is 404 for a missing route, 401 when signed out, and validated like a new route', async () => {
    const owner = await signedIn();
    await suggest(owner, randomUUID(), body()).expect(404);
    const routeId = await newRoute(owner, 1800);
    await request(app).post(`/api/routes/${routeId}/updates`).set('Origin', ORIGIN).send(body()).expect(401);
    await suggest(owner, routeId, { points: [{ at: WEST }] }).expect(400);
    await suggest(owner, routeId, { ...body(), fareCents: 0 }).expect(400);
  });
});
