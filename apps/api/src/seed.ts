// Seed data for local development and tests (spec §15 M2): the real M0 routes r1–r3
// and their ranks, from prisma/seed/routes.json. Idempotent: fixed ids, upserted.
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { z } from 'zod';
import { LngLatSchema } from '@taxi/shared';
import type { PrismaClient } from './generated/prisma/client.ts';
import { upsertSeedRank, upsertSeedRoute } from './geo/seed.ts';

export const SEED_USER = { id: 'seed-user-1', name: 'Seed', email: 'seed-1@seed.invalid' } as const;

const EndpointSchema = z.object({ rankId: z.uuid().nullable(), note: z.string().optional() });

const SeedFileSchema = z.object({
  ranks: z.array(z.object({ id: z.uuid(), name: z.string().min(1), location: LngLatSchema })),
  routes: z.array(
    z.object({
      key: z.string(),
      routeId: z.uuid(),
      submissionId: z.uuid(),
      origin: LngLatSchema,
      originEndpoint: EndpointSchema,
      destination: LngLatSchema,
      destinationEndpoint: EndpointSchema,
      dots: z.array(LngLatSchema),
      geometry: z.array(LngLatSchema).min(2),
    }),
  ),
});
export type SeedFile = z.infer<typeof SeedFileSchema>;

export function loadSeedFile(): SeedFile {
  const path = new URL('../prisma/seed/routes.json', import.meta.url);
  return SeedFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export async function seed(pool: pg.Pool, prisma: PrismaClient): Promise<SeedFile> {
  const data = loadSeedFile();
  await prisma.user.upsert({ where: { id: SEED_USER.id }, create: SEED_USER, update: SEED_USER });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const rank of data.ranks) await upsertSeedRank(client, { ...rank, createdById: SEED_USER.id });
    for (const r of data.routes) {
      await upsertSeedRoute(client, {
        routeId: r.routeId,
        submissionId: r.submissionId,
        authorId: SEED_USER.id,
        origin: r.origin,
        destination: r.destination,
        originRankId: r.originEndpoint.rankId,
        destinationRankId: r.destinationEndpoint.rankId,
        dots: r.dots,
        geometry: r.geometry,
      });
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return data;
}
