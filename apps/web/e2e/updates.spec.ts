// Route updates and votes (spec §6, §7.4, M7): suggesting an update from the drawer, the
// review toggle between the current version and the update, and another user voting.
// Places are in the Johannesburg CBD, inside both the CI road fixture and the Gauteng import.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { CreatedRouteSchema, type LngLat } from '@taxi/shared';
import { BROWSE_FIXTURE, ORIGIN, VOTER_STATE, clickAt, openMap, type BrowseFixture } from './helpers.ts';

const fx = JSON.parse(readFileSync(BROWSE_FIXTURE, 'utf8')) as BrowseFixture;

/** Albertina Sisulu Road, one-way eastbound (as in the drawing tests). */
const WEST: LngLat = [28.0435, -26.20455];
const MIDDLE: LngLat = [28.0448, -26.2044];
const EAST: LngLat = [28.046, -26.20424];

/** Opens a route's drawer through search (by a word only it has). Place search is stubbed empty. */
async function openRoute(page: Page, text: string) {
  await page.route('https://api.maptiler.com/geocoding/**', (route) => route.fulfill({ json: { type: 'FeatureCollection', features: [] } }));
  await page.getByRole('combobox', { name: 'Search places, ranks and routes' }).fill(text);
  await page.getByRole('option', { name: new RegExp(text) }).click();
  await page.waitForFunction(() => !window.__map!.isMoving());
}

test('suggests an update to a route from its drawer', async ({ page }) => {
  // A route of the run's own user, so the update is theirs too.
  const tag = randomUUID().replace(/-/g, '').slice(0, 8);
  const nickname = `via E2E update ${tag}`;
  const res = await page.request.post('/api/routes', {
    headers: { Origin: ORIGIN },
    data: { points: [{ at: WEST }, { at: EAST }], nickname, fareCents: 1800, operatingStart: '05:00', operatingEnd: '20:00' },
  });
  expect(res.status()).toBe(201);
  const { routeId } = CreatedRouteSchema.parse(await res.json());

  await openMap(page, MIDDLE, 16);
  await openRoute(page, nickname);
  const drawer = page.getByRole('region', { name: /roadside pickup/ });
  await expect(drawer.getByText('New', { exact: true })).toBeVisible();
  await drawer.getByRole('button', { name: 'Suggest a route update' }).click();

  // The toolbar opens for the update, with an empty drawing (§7.4.2).
  await expect(page.getByText(/^Suggesting an update to/)).toBeVisible();
  await expect(drawer).toBeHidden();
  await page.evaluate((center) => window.__map!.jumpTo({ center, zoom: 17 }), MIDDLE);
  await page.getByRole('button', { name: 'Add dots' }).click();
  await page.waitForFunction(() => window.__map!.getCanvas().closest('.placing') !== null);
  await clickAt(page, WEST);
  await clickAt(page, MIDDLE);
  await clickAt(page, EAST);
  const confirm = page.getByRole('button', { name: 'Confirm' });
  await expect(confirm).toBeEnabled();
  await confirm.click();

  // The details start from the current version (§7.4.3).
  await expect(page.getByRole('heading', { name: 'About this update' })).toBeVisible();
  await expect(page.getByLabel('Nickname')).toHaveValue(nickname);
  await expect(page.getByLabel('Fare (rand)')).toHaveValue('18');
  await expect(page.getByLabel('From')).toHaveValue('05:00');
  await page.getByLabel('Fare (rand)').fill('20');
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/routes/${routeId}/updates`));
  await page.getByRole('button', { name: 'Save the update' }).click();
  expect((await saved).status()).toBe(201);

  // Back in the drawer, on the new update, with the review open.
  await expect(page.getByRole('status')).toHaveText(/^Update suggested\. Voting closes \d{1,2} [A-Z][a-z]{2} \d{4}\.$/);
  const review = drawer.getByRole('group', { name: /^Review until/ });
  await expect(review).toBeVisible();
  const update = review.getByRole('radio', { name: /^Update by E2E/ });
  await expect(update).toBeChecked();
  await expect(drawer.getByText(/^R20 · reported/)).toBeVisible();
  // It's the user's own update: no voting on it (rule 16).
  await expect(drawer.getByText("You added this version, so you can't vote on it.")).toBeVisible();
  await expect(drawer.getByRole('button', { name: /^Vote up/ })).toBeDisabled();
  await page.waitForFunction(() => window.__map!.queryRenderedFeatures({ layers: ['route-selected-line'] }).length > 0);

  // The toggle previews the current version.
  await review.getByRole('radio', { name: 'Current version' }).check();
  await expect(drawer.getByText(/^R18 · reported/)).toBeVisible();
});

test('another user votes on a route', async ({ browser }) => {
  const context = await browser.newContext({ storageState: VOTER_STATE });
  const page = await context.newPage();
  await openMap(page, [28.049, -26.2039], 16);
  await openRoute(page, `via E2E Albertina ${fx.tag}`);
  const drawer = page.getByRole('region', { name: new RegExp(`E2E Kine ${fx.tag}`) });

  const up = drawer.getByRole('button', { name: /^Vote up/ });
  await expect(up).toBeEnabled();
  const voted = page.waitForResponse((r) => r.url().includes('/vote') && r.request().method() === 'PUT');
  await up.click();
  expect((await voted).status()).toBe(200);
  await expect(up).toHaveAttribute('aria-pressed', 'true');
  await expect(drawer.getByText('+1', { exact: true })).toBeVisible();

  // Pressing it again withdraws the vote.
  await up.click();
  await expect(up).toHaveAttribute('aria-pressed', 'false');
  await expect(drawer.getByText('0', { exact: true })).toBeVisible();
  await context.close();
});

test('hide new routes takes new routes off the map', async ({ page }) => {
  await openMap(page, [28.049, -26.2039], 16);
  await page.waitForFunction(() => window.__map!.queryRenderedFeatures({ layers: ['routes-hit'] }).length > 0);
  await page.getByLabel('Hide new routes').check();
  // Every e2e route is new (no votes): none is left in view.
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          window.__map!.queryRenderedFeatures({ layers: ['routes-hit'] }).some((f) => (f as { properties: { routeId: string } }).properties.routeId === id),
        fx.routeA,
      ),
    )
    .toBe(false);
  await page.getByLabel('Hide new routes').uncheck();
});
