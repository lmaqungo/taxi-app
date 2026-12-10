import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from './generated/prisma/client.ts';

/**
 * Connections are few and long-lived: one API instance (spec §10), and every new
 * connection pays ~0.6 s loading PostGIS/PROJ on its first spatial query (M0).
 * `geo.warmUp` opens all of them before the server listens.
 */
export const POOL_SIZE = 4;

/** The one connection pool, shared by Prisma (non-spatial) and the `geo` module (spatial SQL). */
export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: POOL_SIZE, idleTimeoutMillis: 0 });
}

export function createPrisma(pool: pg.Pool): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg(pool) });
}
