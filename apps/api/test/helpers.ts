import type pg from 'pg';
import { createPool, createPrisma } from '../src/db.ts';
import { loadEnv } from '../src/env.ts';

export function testDb() {
  const pool = createPool(loadEnv().databaseUrl);
  const prisma = createPrisma(pool);
  return { pool, prisma };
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
