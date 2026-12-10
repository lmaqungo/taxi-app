// `pnpm db:seed` (Prisma's seed hook, prisma.config.ts).
import { createPool, createPrisma } from '../src/db.ts';
import { loadEnv } from '../src/env.ts';
import { seed } from '../src/seed.ts';

const pool = createPool(loadEnv().databaseUrl);
const prisma = createPrisma(pool);
try {
  const data = await seed(pool, prisma);
  console.info(`seed: ${data.ranks.length} ranks, ${data.routes.length} routes`);
} finally {
  await prisma.$disconnect();
  await pool.end();
}
