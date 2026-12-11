// Spec §5 invariants enforced by the database itself (CHECKs, unique and partial
// unique indexes in prisma/migrations). Needs the database up and migrated.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { insertTestRank, insertTestRoute, insertTestSubmission } from '../src/geo/testing.ts';
import { expectViolation, inRollback, testDb } from './helpers.ts';

const { pool, prisma } = testDb();
const author = { id: `test-${randomUUID()}`, name: `Test author ${randomUUID()}`, email: `${randomUUID()}@example.test` };
const voter = { id: `test-${randomUUID()}`, name: `Test voter ${randomUUID()}`, email: `${randomUUID()}@example.test` };

beforeAll(async () => {
  // Users are created with Prisma (exercising the client on the shared pool) and
  // committed, so each test's rolled-back transaction can reference them.
  await prisma.user.createMany({ data: [author, voter] });
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [author.id, voter.id] } } });
  await prisma.$disconnect();
  await pool.end();
});

async function newRoute(client: pg.PoolClient): Promise<{ routeId: string; submissionId: string }> {
  const routeId = await insertTestRoute(client);
  const submissionId = await insertTestSubmission(client, { routeId, authorId: author.id });
  return { routeId, submissionId };
}

describe('submission fare (rule 13)', () => {
  it('accepts no fare, and a fare in range with its date', () =>
    inRollback(pool, async (client) => {
      const routeId = await insertTestRoute(client);
      await insertTestSubmission(client, { routeId, authorId: author.id, state: 'pending' });
      await insertTestSubmission(client, {
        routeId,
        authorId: author.id,
        state: 'pending',
        fareCents: 50_000,
        fareReportedAt: new Date(),
      });
    }));

  it.each([0, -100, 50_001])('rejects a fare of %i cents', (fareCents) =>
    inRollback(pool, async (client) => {
      const routeId = await insertTestRoute(client);
      await expectViolation(client, 'submission_fare_range', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, fareCents, fareReportedAt: new Date() }),
      );
    }));

  it('rejects a fare without its reported date', () =>
    inRollback(pool, async (client) => {
      const routeId = await insertTestRoute(client);
      await expectViolation(client, 'submission_fare_has_date', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, fareCents: 1800 }),
      );
    }));
});

describe('route versions (rules 5 and 7)', () => {
  it('allows only one current submission per route', () =>
    inRollback(pool, async (client) => {
      const { routeId } = await newRoute(client);
      await expectViolation(client, 'submission_one_current_per_route', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, state: 'current' }),
      );
      // Pending updates and history versions are fine alongside the current one.
      await insertTestSubmission(client, { routeId, authorId: author.id, state: 'pending' });
      await insertTestSubmission(client, { routeId, authorId: author.id, state: 'history', replacedAt: new Date() });
    }));

  it('sets replaced_at exactly for history submissions', () =>
    inRollback(pool, async (client) => {
      const routeId = await insertTestRoute(client);
      await expectViolation(client, 'submission_replaced_iff_history', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, state: 'history' }),
      );
      await expectViolation(client, 'submission_replaced_iff_history', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, state: 'pending', replacedAt: new Date() }),
      );
    }));

  it('opens and closes a review round with both timestamps together', () =>
    inRollback(pool, async (client) => {
      const routeId = await insertTestRoute(client);
      await expectViolation(client, 'route_round_both_or_neither', () =>
        client.query('UPDATE route SET round_started_at = now() WHERE id = $1', [routeId]),
      );
      await client.query(
        `UPDATE route SET round_started_at = now(), round_ends_at = now() + interval '14 days' WHERE id = $1`,
        [routeId],
      );
    }));
});

describe('rank endpoints (rule 1)', () => {
  it('rejects the same rank as origin and destination', () =>
    inRollback(pool, async (client) => {
      const rankId = await insertTestRank(client, { name: 'Test rank', location: [28.0473, -26.2041], createdById: author.id });
      const routeId = await insertTestRoute(client);
      await expectViolation(client, 'submission_ranks_differ', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, originRankId: rankId, destinationRankId: rankId }),
      );
    }));

  it('rejects an origin and destination closer than 50 m', () =>
    inRollback(pool, async (client) => {
      const routeId = await insertTestRoute(client);
      // About 40 m apart along a line of latitude, then about 60 m.
      await expectViolation(client, 'submission_endpoints_apart', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, origin: [28.0473, -26.2041], destination: [28.0477, -26.2041] }),
      );
      await insertTestSubmission(client, { routeId, authorId: author.id, origin: [28.0473, -26.2041], destination: [28.0479, -26.2041] });
    }));
});

describe('endpoint labels (§4)', () => {
  it('labels roadside ends only', () =>
    inRollback(pool, async (client) => {
      const rankId = await insertTestRank(client, { name: 'Test rank', location: [28.0473, -26.2041], createdById: author.id });
      const routeId = await insertTestRoute(client);
      await insertTestSubmission(client, { routeId, authorId: author.id, state: 'pending', originLabel: 'Corner shop', destinationLabel: 'Clinic' });
      await expectViolation(client, 'submission_origin_label_roadside', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, state: 'pending', originRankId: rankId, originLabel: 'Corner shop' }),
      );
      await expectViolation(client, 'submission_destination_label_roadside', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, state: 'pending', destinationRankId: rankId, destinationLabel: 'Clinic' }),
      );
    }));

  it('gives rank ends no street (the rank names them)', () =>
    inRollback(pool, async (client) => {
      const routeId = await insertTestRoute(client);
      const rankId = await insertTestRank(client, { name: 'Street test rank', location: [28.0473, -26.2041], createdById: author.id });
      await expectViolation(client, 'submission_origin_street_roadside', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, state: 'pending', originRankId: rankId, originStreet: 'Bree Street' }),
      );
      await expectViolation(client, 'submission_destination_street_roadside', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, state: 'pending', destinationRankId: rankId, destinationStreet: 'Bree Street' }),
      );
    }));

  it.each(['', 'x'.repeat(61)])('rejects a label of %j', (label) =>
    inRollback(pool, async (client) => {
      const routeId = await insertTestRoute(client);
      await expectViolation(client, 'submission_origin_label_length', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, originLabel: label }),
      );
      await expectViolation(client, 'submission_destination_label_length', () =>
        insertTestSubmission(client, { routeId, authorId: author.id, destinationLabel: label }),
      );
    }));
});

describe('votes (rule 15)', () => {
  it('accepts +1 and -1, and rejects other values', () =>
    inRollback(pool, async (client) => {
      const { submissionId } = await newRoute(client);
      await expectViolation(client, 'vote_value', () =>
        client.query('INSERT INTO vote (user_id, submission_id, value, updated_at) VALUES ($1, $2, 2, now())', [
          voter.id,
          submissionId,
        ]),
      );
      await client.query('INSERT INTO vote (user_id, submission_id, value, updated_at) VALUES ($1, $2, -1, now())', [
        voter.id,
        submissionId,
      ]);
    }));

  it('allows one vote per user per submission', () =>
    inRollback(pool, async (client) => {
      const { submissionId } = await newRoute(client);
      const insert = () =>
        client.query('INSERT INTO vote (user_id, submission_id, value, updated_at) VALUES ($1, $2, 1, now())', [
          voter.id,
          submissionId,
        ]);
      await insert();
      await expectViolation(client, 'vote_pkey', insert);
    }));
});

describe('reports', () => {
  it('target exactly one rank or submission', () =>
    inRollback(pool, async (client) => {
      const { submissionId } = await newRoute(client);
      const rankId = await insertTestRank(client, { name: 'Test rank', location: [28.0473, -26.2041], createdById: author.id });
      const insert = (rank: string | null, submission: string | null) =>
        client.query(
          `INSERT INTO report (id, reporter_id, rank_id, submission_id, reason)
           VALUES (gen_random_uuid(), $1, $2, $3, 'test')`,
          [voter.id, rank, submission],
        );
      await expectViolation(client, 'report_one_target', () => insert(rankId, submissionId));
      await expectViolation(client, 'report_one_target', () => insert(null, null));
      await insert(rankId, null);
      await insert(null, submissionId);
    }));
});

describe('Prisma client on the shared pool', () => {
  it('reads models that have geometry columns', async () => {
    expect(await prisma.user.count({ where: { id: author.id } })).toBe(1);
    expect(typeof (await prisma.rank.count())).toBe('number');
  });
});

describe('rank change log (§4 RankChange)', () => {
  const log = (client: pg.PoolClient, rankId: string, kind: string, newName: string | null) =>
    client.query(
      `INSERT INTO rank_change (id, rank_id, user_id, kind, old_name, new_name)
       VALUES (gen_random_uuid(), $1, $2, $3::rank_change_kind, 'Old name', $4)`,
      [rankId, author.id, kind, newName],
    );

  it('accepts a rename with its new name and a delete without one', () =>
    inRollback(pool, async (client) => {
      const rankId = await insertTestRank(client, { name: 'Logged', location: [28.0473, -26.2041], createdById: author.id });
      await log(client, rankId, 'rename', 'New name');
      await log(client, rankId, 'delete', null);
    }));

  it('rejects a rename without a new name, and a delete with one', () =>
    inRollback(pool, async (client) => {
      const rankId = await insertTestRank(client, { name: 'Logged', location: [28.0473, -26.2041], createdById: author.id });
      await expectViolation(client, 'rank_change_new_name', () => log(client, rankId, 'rename', null));
      await expectViolation(client, 'rank_change_new_name', () => log(client, rankId, 'delete', 'New name'));
    }));
});
