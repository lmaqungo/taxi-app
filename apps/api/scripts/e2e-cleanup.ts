// Deletes what the Playwright tests (apps/web/e2e) created: users with emails ending in
// E2E_DOMAIN, their routes and their ranks. `pnpm --filter @taxi/api e2e:cleanup`.
import { createPool, createPrisma } from '../src/db.ts';
import { loadEnv } from '../src/env.ts';
import { deleteRoutes } from '../src/geo/seed.ts';

/** Keep in step with apps/web/e2e/helpers.ts. */
const E2E_DOMAIN = '@e2e.invalid';

const pool = createPool(loadEnv().databaseUrl);
const prisma = createPrisma(pool);
const byE2e = { email: { endsWith: E2E_DOMAIN } };

const routes = await prisma.submission.findMany({ where: { author: byE2e }, select: { routeId: true }, distinct: ['routeId'] });
await deleteRoutes(pool, routes.map((r) => r.routeId));
await prisma.rankChange.deleteMany({ where: { OR: [{ user: byE2e }, { rank: { createdBy: byE2e } }] } });
await prisma.rank.deleteMany({ where: { createdBy: byE2e } });
const { count } = await prisma.user.deleteMany({ where: byE2e });
console.info(`e2e cleanup: ${routes.length} routes, ${count} users`);
await prisma.$disconnect();
await pool.end();
