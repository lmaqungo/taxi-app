// `pnpm db:seed` (Prisma's seed hook, prisma.config.ts).
import { createAuth } from '../src/auth.ts';
import { createPool, createPrisma } from '../src/db.ts';
import { loadEnv } from '../src/env.ts';
import { DEV_ACCOUNT, seed } from '../src/seed.ts';

const env = loadEnv();
const pool = createPool(env.databaseUrl);
const prisma = createPrisma(pool);
const auth = createAuth({ prisma, secret: env.betterAuthSecret, baseURL: env.betterAuthUrl, rateLimit: false });
try {
  const data = await seed(pool, prisma, auth);
  console.info(`seed: ${data.ranks.length} ranks, ${data.routes.length} routes, dev account ${DEV_ACCOUNT.email}`);
} finally {
  await prisma.$disconnect();
  await pool.end();
}
