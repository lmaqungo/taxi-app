// Path computation for drawn routes (spec §7.3) and POST /api/legs (§7.1.6, §7.3.7).
// Ported from the M0 spike's server/test/nodes.test.ts. Every place used here lies in the
// Johannesburg CBD, inside both the CI road fixture and the local Gauteng import.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LegsResponseSchema, MAX_DOTS, type LngLat } from '@taxi/shared';
import { warmUp } from '../src/geo/index.ts';
import { Aborted, routeLegs, routeThrough, withRouting } from '../src/geo/legs.ts';
import { distanceM, lengthM, matchScore, plainShortestPath, pointsAlong } from '../src/geo/testing.ts';
import { testApp } from './helpers.ts';

const { pool, prisma, auth, app } = testApp();
const ORIGIN = new URL(auth.options.baseURL).origin;
const DOMAIN = '@legs-test.invalid';

type Line = { type: 'LineString'; coordinates: LngLat[] };
let reference: Line;

/** Albertina Sisulu Road in the CBD is one-way eastbound (osm2pgrouting: reverse_cost < 0). */
const ALBERTINA_WEST: LngLat = [28.0435, -26.20455];
const ALBERTINA_EAST: LngLat = [28.046, -26.20424];
/** The M2 motorway south of the CBD, eastbound only: driving it backwards has no legal way nearby. */
const M2_WEST: LngLat = [28.02137, -26.213183];
const M2_EAST: LngLat = [28.026869, -26.2124];

const route = (points: LngLat[]) => withRouting(pool, undefined, (db) => routeThrough(db, points));
const legs = (points: LngLat[]) => withRouting(pool, undefined, (db) => routeLegs(db, points));

beforeAll(async () => {
  await warmUp(pool, { info: () => undefined, warn: () => undefined }); // as the server does before it listens
  // A ~3 km reference across the CBD's one-way grid.
  const ref = await plainShortestPath(pool, [28.03, -26.205], [28.058, -26.193]);
  if (!ref) throw new Error('no reference path: is the road network imported?');
  reference = ref;
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.$disconnect();
  await pool.end();
});

describe('dots along a known route', () => {
  it('dots every ~300 m reproduce the route, ending at mid-street first and last dots, under 1 s', async () => {
    const km = await lengthM(pool, reference);
    const marks = [40];
    for (let m = 300; m < km - 200; m += 300) marks.push(m);
    marks.push(km - 40);
    const points = await pointsAlong(pool, reference, marks);

    const { result, timing } = await route(points);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.legs).toHaveLength(points.length - 1);
    expect(result.legs.filter((l) => l.status === 'no_path')).toEqual([]);
    // 'detour' is only a hint; a correct leg can bend enough to be flagged.
    expect(result.legs.filter((l) => l.status === 'detour').length).toBeLessThanOrEqual(1);
    expect(timing.computeMs).toBeLessThan(1000);

    // Rule 9: the path starts and ends at the (snapped) first and last dots.
    const coords = result.geometry.coordinates;
    expect(await distanceM(pool, coords[0]!, points[0]!)).toBeLessThan(2);
    expect(await distanceM(pool, coords.at(-1)!, points.at(-1)!)).toBeLessThan(2);
    const match = await matchScore(pool, result.geometry, reference);
    expect(match.resultInRef).toBeGreaterThan(0.95);
    expect(match.refInResult).toBeGreaterThan(0.95);
    expect(result.lengthM).toBeCloseTo(result.legs.reduce((s, l) => s + l.lengthM, 0), 0);
  });

  it('snaps each dot onto its street and names the street', async () => {
    const { result } = await legs([ALBERTINA_WEST, ALBERTINA_EAST]);
    const leg = result[0]!;
    expect(leg.fromStreet).toBe('Albertina Sisulu Road');
    expect(leg.toStreet).toBe('Albertina Sisulu Road');
    expect(await distanceM(pool, leg.from, ALBERTINA_WEST)).toBeLessThan(20);
    expect(leg.geometry?.coordinates[0]).toEqual(leg.from);
    expect(leg.geometry?.coordinates.at(-1)).toEqual(leg.to);
  });

  it('gives an empty leg for a dot on the same spot as the previous one', async () => {
    const { result } = await route([ALBERTINA_WEST, ALBERTINA_WEST, ALBERTINA_EAST]);
    expect(result.status).toBe('ok');
    expect(result.legs.map((l) => [l.status, l.lengthM > 0, l.geometry !== null])).toEqual([
      ['ok', false, false],
      ['ok', true, true],
    ]);
  });

  it('is empty when every dot lands on one spot', async () => {
    const { result } = await route([ALBERTINA_WEST, ALBERTINA_WEST]);
    expect(result.status).toBe('empty');
  });
});

describe('one-way streets and leg status (§7.3.3)', () => {
  it('an eastbound leg follows the street', async () => {
    const { result } = await legs([ALBERTINA_WEST, ALBERTINA_EAST]);
    expect(result[0]!.status).toBe('ok');
    expect(result[0]!.lengthM).toBeLessThan(result[0]!.straightM * 1.1);
  });

  it('a westbound leg (against the one-way) is a detour, which is a warning, not a failure', async () => {
    const { result } = await route([ALBERTINA_EAST, ALBERTINA_WEST]);
    expect(result.legs[0]!.status).toBe('detour');
    expect(result.status).toBe('ok');
  });

  it('a leg with no legal way is no_path, and the route is refused (rule 10)', async () => {
    const { result } = await route([M2_EAST, M2_WEST]);
    expect(result.status).toBe('no_path');
    expect(result.legs[0]).toMatchObject({ status: 'no_path', geometry: null, lengthM: 0 });
    expect(result.legs[0]!.straightM).toBeGreaterThan(400);
  });
});

describe('incremental legs (§7.3.7)', () => {
  it('a stretch of the route gives the same legs as the whole route', async () => {
    const points = await pointsAlong(pool, reference, [40, 400, 800, 1200, 1600]);
    const whole = (await legs(points)).result;
    const part = (await legs(points.slice(1, 4))).result;
    expect(part).toEqual(whole.slice(1, 3));
  });
});

describe('cancelling abandoned work', () => {
  it('stops before starting when the signal has already aborted', async () => {
    await expect(withRouting(pool, AbortSignal.abort(), (db) => routeLegs(db, [ALBERTINA_WEST, ALBERTINA_EAST]))).rejects.toBeInstanceOf(
      Aborted,
    );
  });

  it('cancels the running query in the database', async () => {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 100);
    const started = performance.now();
    await expect(withRouting(pool, ctl.signal, (db) => db.query('SELECT pg_sleep(5)'))).rejects.toBeInstanceOf(Aborted);
    expect(performance.now() - started).toBeLessThan(2000);
    // The pool still works.
    expect((await pool.query<{ one: number }>('SELECT 1 AS one')).rows[0]!.one).toBe(1);
  });

  it("never hands a cancelled connection to the next request, so a late cancel can't stop its query", async () => {
    // The client goes just as the work ends: the cancel may arrive after it finished.
    const ctl = new AbortController();
    let cancelledPid = 0;
    await withRouting(pool, ctl.signal, async (db) => {
      cancelledPid = (await db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
      ctl.abort();
    }).catch((err: unknown) => {
      if (!(err instanceof Aborted)) throw err;
    });
    const next = await withRouting(pool, undefined, async (db) => {
      await db.query('SELECT pg_sleep(0.2)');
      return (await db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
    });
    expect(cancelledPid).toBeGreaterThan(0);
    expect(next.result).not.toBe(cancelledPid);
  });
});

async function signedIn() {
  const agent = request.agent(app);
  await agent
    .post('/api/auth/sign-up/email')
    .send({ name: `L ${randomUUID().slice(0, 12)}`, email: `${randomUUID()}${DOMAIN}`, password: 'correct horse battery' })
    .expect(200);
  return agent;
}

describe('POST /api/legs', () => {
  it('refuses anonymous requests', async () => {
    await request(app).post('/api/legs').set('Origin', ORIGIN).send({ runs: [[ALBERTINA_WEST, ALBERTINA_EAST]] }).expect(401);
  });

  it('returns the legs of each run, with queue and compute timing', async () => {
    const agent = await signedIn();
    const res = await agent
      .post('/api/legs')
      .set('Origin', ORIGIN)
      .send({ runs: [[ALBERTINA_WEST, ALBERTINA_EAST], [ALBERTINA_EAST, ALBERTINA_WEST, ALBERTINA_EAST]] })
      .expect(200);
    const body = LegsResponseSchema.parse(res.body);
    expect(body.runs.map((r) => r.map((l) => l.status))).toEqual([['ok'], ['detour', 'ok']]);
    expect(res.headers['server-timing']).toMatch(/^queue;dur=[\d.]+, compute;dur=[\d.]+$/);
  });

  it('refuses dots outside the covered region (§7.3.8)', async () => {
    const agent = await signedIn();
    const res = await agent
      .post('/api/legs')
      .set('Origin', ORIGIN)
      .send({ runs: [[ALBERTINA_WEST, [18.42, -33.92]]] }) // Cape Town
      .expect(422);
    expect(res.body).toMatchObject({ error: "This area isn't covered yet." });
  });

  it('rejects bad input', async () => {
    const agent = await signedIn();
    const send = (body: object) => agent.post('/api/legs').set('Origin', ORIGIN).send(body);
    await send({ runs: [[ALBERTINA_WEST]] }).expect(400);
    await send({ runs: [Array.from({ length: MAX_DOTS + 1 }, () => ALBERTINA_WEST)] }).expect(400);
    await send({ runs: [[[-26.2, 28.04], ALBERTINA_EAST]] }).expect(400); // [lat, lng]
  });

  it('refuses requests from other origins (CSRF)', async () => {
    const agent = await signedIn();
    await agent.post('/api/legs').set('Origin', 'https://evil.example').send({ runs: [[ALBERTINA_WEST, ALBERTINA_EAST]] }).expect(403);
  });
});
