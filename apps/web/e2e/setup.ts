import { randomUUID } from 'node:crypto';
import { request } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { AUTH_STATE, BROWSE_FIXTURE, E2E_DOMAIN, ORIGIN, VOTER_STATE, type BrowseFixture } from './helpers.ts';
import { BROWSE } from './places.ts';

/** Signs up a fresh e2e user in a new request context, signed in. */
async function signUp() {
  const ctx = await request.newContext({ baseURL: ORIGIN, extraHTTPHeaders: { Origin: ORIGIN } });
  const res = await ctx.post('/api/auth/sign-up/email', {
    data: { name: `E2E ${randomUUID().slice(0, 12)}`, email: `${randomUUID()}${E2E_DOMAIN}`, password: 'correct horse battery' },
  });
  if (!res.ok()) throw new Error(`e2e sign-up failed: HTTP ${res.status()} ${await res.text()}`);
  return ctx;
}

/**
 * Signs up two fresh users per run and saves their sessions: the one every test runs as,
 * and a voter, who votes on the first one's routes (rule 16: nobody votes on their own).
 * Sign-ups are limited to 5 a minute per IP (spec §9). e2e/teardown.ts deletes them.
 */
export default async function setup(): Promise<void> {
  const ctx = await signUp();
  await ctx.storageState({ path: AUTH_STATE });
  writeFileSync(BROWSE_FIXTURE, JSON.stringify(await createBrowseFixture(ctx)));
  await ctx.dispose();
  const voter = await signUp();
  await voter.storageState({ path: VOTER_STATE });
  await voter.dispose();
}

/** "HH:MM" SAST, `hours` from now. */
function sastIn(hours: number): string {
  const d = new Date(Date.now() + (hours + 2) * 3_600_000); // SAST is UTC+2
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/**
 * The rank and two routes the browse tests read (e2e/browse.spec.ts), made once per run so
 * both projects and retries stay under the daily limit of 10 routes. Hours are set from
 * now: route A is running, route B starts in two hours.
 */
async function createBrowseFixture(ctx: Awaited<ReturnType<typeof request.newContext>>): Promise<BrowseFixture> {
  const tag = randomUUID().replace(/-/g, '').slice(0, 8);
  const ok = async (res: Awaited<ReturnType<typeof ctx.post>>) => {
    if (!res.ok()) throw new Error(`e2e fixture failed: HTTP ${res.status()} ${await res.text()}`);
    return (await res.json()) as Record<string, string>;
  };
  const rankName = `E2E Rank ${tag}`;
  const { rankId } = await ok(
    await ctx.post('/api/ranks', { data: { name: rankName, location: BROWSE.B_FROM, confirmDuplicate: true } }),
  );
  const a = await ok(
    await ctx.post('/api/routes', {
      data: {
        points: [{ at: BROWSE.A_FROM }, { at: BROWSE.A_VIA }, { at: BROWSE.A_TO }],
        destinationLabel: `E2E Kine ${tag}`,
        nickname: `via E2E Albertina ${tag}`,
        operatingStart: sastIn(-1),
        operatingEnd: sastIn(1),
        fareCents: 1500,
      },
    }),
  );
  const b = await ok(
    await ctx.post('/api/routes', {
      data: {
        points: [{ at: BROWSE.B_FROM, rankId }, { at: BROWSE.B_TO }],
        nickname: `via E2E M2 ${tag}`,
        operatingStart: sastIn(2),
        operatingEnd: sastIn(3),
        fareCents: 3000,
      },
    }),
  );
  return { tag, rankId: rankId, rankName, routeA: a['routeId'], routeB: b['routeId'] };
}
