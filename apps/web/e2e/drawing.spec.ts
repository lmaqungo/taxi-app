// The drawing flow (spec §7.1–7.2, M5): the happy path from a rank to a roadside end,
// and a no-path leg that blocks confirm. Places are in the Johannesburg CBD, inside both
// the CI road fixture and the Gauteng import.
import { expect, test } from '@playwright/test';
import { RoutesResponseSchema, type LngLat } from '@taxi/shared';
import { clickAt, createRank, openMap, startAddingDots } from './helpers.ts';

/** Albertina Sisulu Road, one-way eastbound: west to east is a legal route. */
const WEST: LngLat = [28.0435, -26.20455];
const MIDDLE: LngLat = [28.0448, -26.2044];
const EAST: LngLat = [28.046, -26.20424];
/** The M2 motorway, eastbound only: driving it east to west has no legal way nearby. */
const M2_WEST: LngLat = [28.02137, -26.213183];
const M2_EAST: LngLat = [28.026869, -26.2124];

test('draws a route from a rank to a named roadside end, and saves it', async ({ page }) => {
  const rankName = `E2E rank ${Date.now()}`;
  await createRank(page, rankName, WEST);
  await openMap(page, MIDDLE, 17);
  // The rank marker is on the map (and so can be tapped).
  await page.waitForFunction(() => window.__map!.queryRenderedFeatures({ layers: ['ranks-hit'] }).length > 0);

  await startAddingDots(page);
  await clickAt(page, WEST); // on the rank: the route starts there
  await clickAt(page, MIDDLE);
  await clickAt(page, EAST);

  const confirm = page.getByRole('button', { name: 'Confirm' });
  await expect(confirm).toBeEnabled();
  await expect(page.locator('[data-dot="A"]')).toHaveClass(/bg-flag-green/); // a rank end

  // Relabel the roadside end B.
  await page.locator('[data-dot="B"]').click();
  const label = page.getByLabel('Name of this drop-off spot');
  await expect(label).toHaveValue(/roadside drop-off$/);
  await label.fill('Kine Centre');
  await page.getByRole('button', { name: 'Save the name' }).click();

  await confirm.click();
  await page.getByLabel('Nickname').fill('via Albertina Sisulu');
  await page.getByLabel('Fare (rand)').fill('18.50');
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/routes') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save the route' }).click();
  const response = await saved;
  expect(response.status()).toBe(201);
  const { routeId } = (await response.json()) as { routeId: string };

  await expect(page.getByRole('status')).toHaveText('Route added to the map');
  const map = await page.request.get('/api/routes?bbox=28.04,-26.21,28.05,-26.2');
  expect(RoutesResponseSchema.parse(await map.json()).features.map((f) => f.properties.routeId)).toContain(routeId);
});

test('a leg with no legal way is shown and blocks confirm', async ({ page }) => {
  await openMap(page, [28.0241, -26.2128], 16);

  await startAddingDots(page);
  await clickAt(page, M2_EAST);
  await clickAt(page, M2_WEST);

  await expect(page.getByText('No legal way between dots A and B. Move a dot or add one.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm' })).toBeDisabled();
  // The leg is drawn as a dashed straight line (a feature per map tile it crosses).
  await page.waitForFunction(() => window.__map!.queryRenderedFeatures({ layers: ['draft-legs-no-path'] }).length > 0);
});
