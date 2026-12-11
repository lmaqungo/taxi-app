import type pg from 'pg';
import { createApp } from '../src/app.ts';
import { createAuth } from '../src/auth.ts';
import { createPool, createPrisma } from '../src/db.ts';
import { loadEnv } from '../src/env.ts';

export function testDb() {
  const env = loadEnv();
  const pool = createPool(env.databaseUrl);
  const prisma = createPrisma(pool);
  return { pool, prisma, env };
}

/** The api over the test database. Auth rate limits are off unless a test asks for them. */
export function testApp({ rateLimit = false }: { rateLimit?: boolean } = {}) {
  const { pool, prisma, env } = testDb();
  const auth = createAuth({ prisma, secret: env.betterAuthSecret, baseURL: env.betterAuthUrl, rateLimit });
  return { pool, prisma, auth, app: createApp({ pool, prisma, auth }) };
}

/** Runs `fn` in a transaction that is always rolled back, so tests leave no rows behind. */
export async function inRollback(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/**
 * Expects `fn` to fail with the named constraint, inside a savepoint so the
 * surrounding transaction stays usable.
 */
export async function expectViolation(
  client: pg.PoolClient,
  constraint: string,
  fn: () => Promise<unknown>,
): Promise<void> {
  await client.query('SAVEPOINT expect_violation');
  let error: unknown;
  try {
    await fn();
  } catch (err) {
    error = err;
  }
  await client.query('ROLLBACK TO SAVEPOINT expect_violation');
  if (!error) throw new Error(`expected a violation of ${constraint}, but the statement succeeded`);
  const actual = (error as { constraint?: string }).constraint;
  if (actual !== constraint) {
    const got = actual ?? (error instanceof Error ? error.message : JSON.stringify(error));
    throw new Error(`expected a violation of ${constraint}, got ${got}`);
  }
}
