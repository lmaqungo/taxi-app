// Deletes what the Playwright tests (apps/web/e2e) created: users with emails ending in
// E2E_DOMAIN, the routes they created, their updates and votes on other routes, and their
// ranks. `pnpm --filter @taxi/api e2e:cleanup`.
import { createPool, createPrisma } from '../src/db.ts';
import { loadEnv } from '../src/env.ts';
import { deleteRoutes } from '../src/geo/seed.ts';

/** Keep in step with apps/web/e2e/helpers.ts. */
const E2E_DOMAIN = '@e2e.invalid';

const pool = createPool(loadEnv().databaseUrl);
const prisma = createPrisma(pool);
const byE2e = { email: { endsWith: E2E_DOMAIN } };

// A route belongs to the tests when its first version is theirs. On anyone else's route,
// only the tests' own updates go (the tests only suggest updates on their own routes).
const touched = await prisma.submission.findMany({ where: { author: byE2e }, select: { routeId: true }, distinct: ['routeId'] });
const firsts = await prisma.submission.findMany({
  where: { routeId: { in: touched.map((r) => r.routeId) } },
  orderBy: [{ routeId: 'asc' }, { createdAt: 'asc' }],
  distinct: ['routeId'],
  select: { routeId: true, author: { select: { email: true } } },
});
const own = firsts.filter((f) => f.author.email.endsWith(E2E_DOMAIN)).map((f) => f.routeId);
await deleteRoutes(pool, own);

const updates = { author: byE2e, state: 'pending' as const };
await prisma.vote.deleteMany({ where: { OR: [{ user: byE2e }, { submission: updates }] } });
await prisma.submission.deleteMany({ where: updates });
// A round left with no updates closes with nothing to decide.
await prisma.route.updateMany({
  where: { roundEndsAt: { not: null }, submissions: { none: { state: 'pending', deletedAt: null } } },
  data: { roundStartedAt: null, roundEndsAt: null },
});

await prisma.rankChange.deleteMany({ where: { OR: [{ user: byE2e }, { rank: { createdBy: byE2e } }] } });
await prisma.rank.deleteMany({ where: { createdBy: byE2e } });
const { count } = await prisma.user.deleteMany({ where: byE2e });
console.info(`e2e cleanup: ${own.length} routes, ${count} users`);
await prisma.$disconnect();
await pool.end();
