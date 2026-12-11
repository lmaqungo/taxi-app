import { randomUUID } from 'node:crypto';
import { request } from '@playwright/test';
import { AUTH_STATE, E2E_DOMAIN, ORIGIN } from './helpers.ts';

/**
 * Signs up one fresh user per run and saves its session for every test (sign-ups are
 * limited to 5 a minute per IP, spec §9). e2e/teardown.ts deletes it.
 */
export default async function setup(): Promise<void> {
  const ctx = await request.newContext({ baseURL: ORIGIN, extraHTTPHeaders: { Origin: ORIGIN } });
  const res = await ctx.post('/api/auth/sign-up/email', {
    data: { name: `E2E ${randomUUID().slice(0, 12)}`, email: `${randomUUID()}${E2E_DOMAIN}`, password: 'correct horse battery' },
  });
  if (!res.ok()) throw new Error(`e2e sign-up failed: HTTP ${res.status()} ${await res.text()}`);
  await ctx.storageState({ path: AUTH_STATE });
  await ctx.dispose();
}
