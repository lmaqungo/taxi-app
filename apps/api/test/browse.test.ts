// Reading routes (spec §4, §6, §8): the detail drawer, route names, the viewport's filter
// fields, search, and the rank dialog's route list.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  RankDetailSchema,
  RouteDetailSchema,
  SEARCH_LIMIT,
  SearchResponseSchema,
  type Bbox,
  type LngLat,
} from '@taxi/shared';
import { routeById, routesAtRank, searchRanks, searchRoutes, wordPatterns } from '../src/geo/routes.ts';
import { insertTestRank, insertTestRoute, insertTestSubmission, type TestSubmission } from '../src/geo/testing.ts';
import { routesInBbox } from '../src/geo/viewport.ts';
import { inRollback, testApp } from './helpers.ts';

const { pool, prisma, app } = testApp();
const author = { id: `test-${randomUUID()}`, name: `Browse ${randomUUID().slice(0, 12)}`, email: `${randomUUID()}@browse-test.invalid` };

// A box in the Karoo, far from the seed data, so other rows never land in it.
const BOX: Bbox = [22.0, -32.0, 22.1, -31.9];
const A: LngLat = [22.02, -31.98];
const B: LngLat = [22.05, -31.95];
/** A made-up word, so search tests find only their own rows. */
const tag = () => `Zq${randomUUID().replace(/-/g, '').slice(0, 8)}`;

beforeAll(async () => {
  await prisma.user.create({ data: author });
});

afterAll(async () => {
  await prisma.user.delete({ where: { id: author.id } });
  await prisma.$disconnect();
  await pool.end();
});

async function addRoute(db: pg.PoolClient, s: Partial<Omit<TestSubmission, 'routeId' | 'authorId'>> = {}) {
  const routeId = await insertTestRoute(db);
  const submissionId = await insertTestSubmission(db, { routeId, authorId: author.id, origin: A, destination: B, ...s });
  return { routeId, submissionId };
}

const rank = (db: pg.PoolClient, name: string, location: LngLat = A, deletedAt: Date | null = null) =>
  insertTestRank(db, { name, location, createdById: author.id, deletedAt });

describe('routeById (the detail drawer, §6)', () => {
  it('returns the current submission with names, times, fare and its date, path and bbox', () =>
    inRollback(pool, async (db) => {
      const northgate = await rank(db, 'Northgate Mall', B);
      const fareReportedAt = new Date('2026-03-04T10:00:00Z');
      const { routeId, submissionId } = await addRoute(db, {
        originStreet: 'Main Reef Road',
        destinationRankId: northgate,
        nickname: 'via Main Reef',
        operatingStart: '22:00',
        operatingEnd: '04:30',
        operatingNote: 'weekdays only',
        fareCents: 1850,
        fareReportedAt,
      });
      const detail = RouteDetailSchema.parse(await routeById(db, routeId, null));
      expect(detail).toMatchObject({ routeId, name: 'Main Reef Road roadside pickup → Northgate Mall', status: 'new', round: null });
      expect(detail.current).toMatchObject({
        submissionId,
        state: 'current',
        authorName: author.name,
        name: 'Main Reef Road roadside pickup → Northgate Mall',
        net: 0,
        roundScore: null,
        myVote: null,
        mine: false,
        origin: { name: 'Main Reef Road roadside pickup', rankId: null },
        destination: { name: 'Northgate Mall', rankId: northgate },
        nickname: 'via Main Reef',
        operatingStart: '22:00', // overnight, not clamped (rule 12)
        operatingEnd: '04:30',
        operatingNote: 'weekdays only',
        fareCents: 1850,
        fareReportedAt: fareReportedAt.toISOString(), // rule 14
      });
      expect(detail.current.geometry.coordinates).toEqual([A, B]);
      expect(detail.current.bbox).toEqual([A[0], A[1], B[0], B[1]]);
      expect(detail.pending).toEqual([]);
      expect(detail.history).toEqual([]);
    }));

  it('prefers a roadside label to the street, and names an end with no street', () =>
    inRollback(pool, async (db) => {
      const { routeId } = await addRoute(db, { originLabel: 'Kine Centre', originStreet: 'Commissioner Street' });
      const detail = await routeById(db, routeId, null);
      expect(detail?.name).toBe('Kine Centre → Roadside drop-off');
      expect(detail?.current).toMatchObject({ operatingStart: null, operatingEnd: null, fareCents: null, fareReportedAt: null });
    }));

  it('is updated when the current version became current: the later of its creation and the last replacement', () =>
    inRollback(pool, async (db) => {
      const created = new Date('2026-01-01T00:00:00Z');
      const replaced = new Date('2026-02-01T00:00:00Z');
      const { routeId } = await addRoute(db, { createdAt: created });
      expect((await routeById(db, routeId, null))?.updatedAt).toBe(created.toISOString());
      await insertTestSubmission(db, { routeId, authorId: author.id, origin: A, destination: B, state: 'history', replacedAt: replaced });
      expect((await routeById(db, routeId, null))?.updatedAt).toBe(replaced.toISOString());
    }));

  it('is null for an unknown route, or one whose current submission is deleted (rule 17)', () =>
    inRollback(pool, async (db) => {
      expect(await routeById(db, randomUUID(), null)).toBeNull();
      const { routeId } = await addRoute(db, { deletedAt: new Date() });
      expect(await routeById(db, routeId, null)).toBeNull();
    }));
});

describe('GET /api/routes/:routeId', () => {
  it('serves a seeded route, never cached and with no email', async () => {
    const res = await request(app).get('/api/routes/5eed0002-0000-4000-8000-000000000001').expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const detail = RouteDetailSchema.parse(res.body);
    expect(detail.name).toMatch(/→ Northgate Mall$/);
    expect(JSON.stringify(res.body)).not.toMatch(/@/);
  });

  it('is 404 for an unknown route and 400 for a malformed id', async () => {
    await request(app).get(`/api/routes/${randomUUID()}`).expect(404);
    await request(app).get('/api/routes/not-a-uuid').expect(400);
  });
});

describe('routesInBbox properties (the filters, §8)', () => {
  it('carries the name and the fields the filters read', () =>
    inRollback(pool, async (db) => {
      const ext = await rank(db, 'Cosmo City Ext 0');
      const { routeId } = await addRoute(db, {
        originRankId: ext,
        destinationLabel: 'Slovo Park',
        operatingStart: '05:00',
        operatingEnd: '20:00',
        fareCents: 1500,
        fareReportedAt: new Date(),
      });
      const feature = (await routesInBbox(db, BOX)).features.find((f) => f.properties.routeId === routeId);
      expect(feature?.properties).toMatchObject({
        name: 'Cosmo City Ext 0 → Slovo Park',
        originRankId: ext,
        destinationRankId: null,
        operatingStart: '05:00',
        operatingEnd: '20:00',
        fareCents: 1500,
        status: 'new',
      });
      expect(Date.parse(feature!.properties.updatedAt)).not.toBeNaN();
    }));
});

describe('search (§8)', () => {
  it('escapes LIKE wildcards in the words of a query', () => {
    expect(wordPatterns('50% off_peak')).toEqual(['%50\\%%', '%off\\_peak%']);
    expect(wordPatterns('a\\b')).toEqual(['%a\\\\b%']);
  });

  it('finds ranks by any part of the name and by a misspelling, not deleted ones', () =>
    inRollback(pool, async (db) => {
      const word = tag();
      const id = await rank(db, `${word} Taxi Rank`);
      await rank(db, `${word} Old Rank`, A, new Date());
      expect((await searchRanks(db, `${word} taxi`)).map((r) => r.rankId)).toEqual([id]);
      expect((await searchRanks(db, `${word.slice(3, 8).toLowerCase()} rank`)).map((r) => r.rankId)).toEqual([id]);
      // One letter swapped: found by trigram word similarity.
      const typo = `${word.slice(0, 5)}${word[6]}${word[5]}${word.slice(7)} taxi rank`;
      expect((await searchRanks(db, typo)).map((r) => r.rankId)).toContain(id);
    }));

  it('treats % and _ as plain characters', () =>
    inRollback(pool, async (db) => {
      // Unescaped, "%%" and "__" would match every name.
      await rank(db, `${tag()} Rank`);
      expect(await searchRanks(db, '%%')).toEqual([]);
      expect(await searchRanks(db, '__')).toEqual([]);
      expect(await searchRoutes(db, '%%')).toEqual([]);
    }));

  it('finds routes by rank name, roadside label, street and nickname', () =>
    inRollback(pool, async (db) => {
      const word = tag();
      const r = await rank(db, `${word} Rank`);
      const byRank = await addRoute(db, { destinationRankId: r });
      const byLabel = await addRoute(db, { originLabel: `${word} Corner` });
      const byStreet = await addRoute(db, { destinationStreet: `${word} Street` });
      const byNickname = await addRoute(db, { nickname: `via ${word}` });
      const found = (await searchRoutes(db, word)).map((h) => h.routeId);
      expect(found.sort()).toEqual([byRank, byLabel, byStreet, byNickname].map((x) => x.routeId).sort());

      const hit = (await searchRoutes(db, `${word} corner`))[0];
      expect(hit).toEqual({ routeId: byLabel.routeId, name: `${word} Corner → Roadside drop-off`, nickname: null });
    }));

  it('leaves out deleted, pending and history submissions', () =>
    inRollback(pool, async (db) => {
      const word = tag();
      await addRoute(db, { nickname: word, deletedAt: new Date() });
      const { routeId } = await addRoute(db, { nickname: 'current one' });
      await insertTestSubmission(db, { routeId, authorId: author.id, state: 'pending', nickname: word });
      await insertTestSubmission(db, { routeId, authorId: author.id, state: 'history', replacedAt: new Date(), nickname: word });
      expect(await searchRoutes(db, word)).toEqual([]);
    }));

  it(`returns at most ${SEARCH_LIMIT} of each`, () =>
    inRollback(pool, async (db) => {
      const word = tag();
      for (let i = 0; i < SEARCH_LIMIT + 2; i++) {
        await rank(db, `${word} Rank ${i}`);
        await addRoute(db, { nickname: `${word} ${i}` });
      }
      expect(await searchRanks(db, word)).toHaveLength(SEARCH_LIMIT);
      expect(await searchRoutes(db, word)).toHaveLength(SEARCH_LIMIT);
    }));
});

describe('GET /api/search', () => {
  it('finds the seeded rank and routes by name', async () => {
    const res = await request(app).get('/api/search').query({ q: 'northgate' }).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = SearchResponseSchema.parse(res.body);
    expect(body.ranks.map((r) => r.name)).toContain('Northgate Mall');
    expect(body.routes.some((r) => r.routeId === '5eed0002-0000-4000-8000-000000000001')).toBe(true);
  });

  it('rejects a missing, too short or too long query with 400', async () => {
    await request(app).get('/api/search').expect(400);
    await request(app).get('/api/search').query({ q: ' a ' }).expect(400);
    await request(app).get('/api/search').query({ q: 'x'.repeat(101) }).expect(400);
  });

  it('stays fast with a few hundred routes to scan', () =>
    inRollback(pool, async (db) => {
      for (let i = 0; i < 300; i++) await addRoute(db, { nickname: `bulk ${i}`, originStreet: `Street ${i}` });
      const started = performance.now();
      await searchRoutes(db, 'street 12');
      expect(performance.now() - started).toBeLessThan(500);
    }));
});

describe('the rank dialog lists its routes (§6)', () => {
  it('lists routes whose current submission starts or ends at the rank, by name', () =>
    inRollback(pool, async (db) => {
      const r = await rank(db, 'Bree Taxi Rank');
      const to = await addRoute(db, { destinationRankId: r, originLabel: 'Zebra Corner' });
      const from = await addRoute(db, { originRankId: r, destinationLabel: 'Alpha Corner' });
      await addRoute(db, { originRankId: r, deletedAt: new Date() });
      const { routeId: updated } = await addRoute(db, { nickname: 'elsewhere' });
      await insertTestSubmission(db, { routeId: updated, authorId: author.id, state: 'pending', originRankId: r });

      expect(await routesAtRank(db, r)).toEqual([
        { routeId: from.routeId, name: 'Bree Taxi Rank → Alpha Corner' },
        { routeId: to.routeId, name: 'Zebra Corner → Bree Taxi Rank' },
      ]);
    }));

  it('GET /api/ranks/:rankId includes them', async () => {
    const res = await request(app).get('/api/ranks/5eed0001-0000-4000-8000-000000000001').expect(200);
    const detail = RankDetailSchema.parse(res.body);
    expect(detail.routes.map((r) => r.routeId)).toContain('5eed0002-0000-4000-8000-000000000001');
  });
});
