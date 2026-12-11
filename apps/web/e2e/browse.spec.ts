// Browsing the map (spec §6, §8, M6): the route drawer, hovering a route, search for
// places, ranks and routes, and the filters. Runs on desktop and on a phone (the `mobile`
// project). The rank and routes come from e2e/setup.ts (BROWSE_FIXTURE).
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { LngLat } from '@taxi/shared';
import { BROWSE_FIXTURE, openMap, type BrowseFixture } from './helpers.ts';
import { BROWSE } from './places.ts';

const fx = JSON.parse(readFileSync(BROWSE_FIXTURE, 'utf8')) as BrowseFixture;

/** The routes drawn on the map now (after the filters). */
async function shownRoutes(page: Page): Promise<string[]> {
  await page.waitForFunction(() => !window.__map!.isMoving() && window.__map!.areTilesLoaded());
  return page.evaluate(() => {
    const ids = window.__map!.queryRenderedFeatures({ layers: ['routes-hit'] }).map((f) => (f as { properties: { routeId: string } }).properties.routeId);
    return [...new Set(ids)].sort();
  });
}

/** Waits until the map shows exactly these of the fixture routes. */
async function expectShown(page: Page, routeIds: string[]): Promise<void> {
  await expect
    .poll(async () => (await shownRoutes(page)).filter((id) => id === fx.routeA || id === fx.routeB))
    .toEqual([...routeIds].sort());
}

/** A point on a route, in page pixels: the middle of its longest rendered piece. */
async function pointOn(page: Page, routeId: string): Promise<{ x: number; y: number }> {
  await expect.poll(async () => (await shownRoutes(page)).includes(routeId)).toBe(true);
  return page.evaluate((routeId) => {
    const map = window.__map!;
    const lines = map
      .queryRenderedFeatures({ layers: ['routes-hit'] })
      .filter((f) => (f as { properties: { routeId: string } }).properties.routeId === routeId)
      .map((f) => (f as { geometry: { coordinates: LngLat[] } }).geometry.coordinates);
    const line = lines.sort((a, b) => b.length - a.length)[0];
    // Halfway between the two middle vertices: on the line even where it bends.
    const i = Math.max(1, Math.floor(line.length / 2));
    const p = map.project(line[i - 1]);
    const q = map.project(line[i]);
    const r = map.getCanvas().getBoundingClientRect();
    return { x: r.left + (p.x + q.x) / 2, y: r.top + (p.y + q.y) / 2 };
  }, routeId);
}

async function search(page: Page, text: string) {
  await page.getByRole('combobox', { name: 'Search places, ranks and routes' }).fill(text);
}

test.beforeEach(async ({ page }) => {
  await openMap(page, BROWSE.BOTH.center, BROWSE.BOTH.zoom);
});

test('tapping a route opens its details; Escape closes them', async ({ page }) => {
  // On a phone too: phone browsers send a click after a tap, which is what MapLibre's
  // tap handling listens for (Playwright's synthetic touch taps send none).
  await page.evaluate(({ center, zoom }) => window.__map!.jumpTo({ center, zoom }), BROWSE.A_VIEW);
  const at = await pointOn(page, fx.routeA);
  await page.mouse.click(at.x, at.y);

  const drawer = page.getByRole('region', { name: new RegExp(`E2E Kine ${fx.tag}`) });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('heading')).toContainText('roadside pickup');
  await expect(drawer.getByText(`via E2E Albertina ${fx.tag}`)).toBeVisible();
  await expect(drawer.getByText(/^R15 · reported [A-Z][a-z]{2} \d{4}$/)).toBeVisible(); // rule 14
  await expect(drawer.getByText(/^\d\d:\d\d–\d\d:\d\d/)).toBeVisible();
  // The selected route is drawn on top in gold.
  await page.waitForFunction(() => window.__map!.queryRenderedFeatures({ layers: ['route-selected-line'] }).length > 0);

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
});

test('hovering a route outlines it and shows its name', async ({ page, isMobile }) => {
  test.skip(isMobile, 'touch screens have no hover');
  await page.evaluate(({ center, zoom }) => window.__map!.jumpTo({ center, zoom }), BROWSE.A_VIEW);
  const at = await pointOn(page, fx.routeA);
  await page.mouse.move(at.x, at.y);
  const tag = page.locator('[data-route-tag]');
  await expect(tag).toContainText(`E2E Kine ${fx.tag}`);
  expect(await page.evaluate(() => JSON.stringify(window.__map!.getFilter('routes-hover-outline')))).toContain(fx.routeA);

  await page.mouse.move(at.x, at.y - 150);
  await expect(tag).toHaveCount(0);
});

test('searching a rank flies there and shows only the routes at it', async ({ page }) => {
  await search(page, fx.rankName);
  await page.getByRole('option', { name: fx.rankName, exact: true }).click();

  const chip = page.getByText(`Routes at ${fx.rankName}`);
  await expect(chip).toBeVisible();
  await page.waitForFunction((at) => {
    const c = window.__map!.getCenter();
    return !window.__map!.isMoving() && Math.abs(c.lng - at[0]) < 0.001 && Math.abs(c.lat - at[1]) < 0.001;
  }, BROWSE.B_FROM);

  await page.evaluate(({ center, zoom }) => window.__map!.jumpTo({ center, zoom }), BROWSE.BOTH);
  await expectShown(page, [fx.routeB]);
  await page.getByRole('button', { name: `Show all routes, not only those at ${fx.rankName}` }).click();
  await expectShown(page, [fx.routeA, fx.routeB]);
});

test('searching a route by nickname opens it', async ({ page }) => {
  await search(page, `E2E M2 ${fx.tag}`);
  await page.getByRole('option', { name: new RegExp(`via E2E M2 ${fx.tag}`) }).click();
  await expect(page.getByRole('region', { name: new RegExp(`^${fx.rankName}`) })).toBeVisible();
});

test('searching a place moves the map there', async ({ page }) => {
  // MapTiler's geocoding, stubbed: CI has no key.
  const place: LngLat = [28.0473, -26.2041];
  await page.route('https://api.maptiler.com/geocoding/**', (route) =>
    route.fulfill({
      json: {
        type: 'FeatureCollection',
        features: [{ id: 'place.e2e', place_name: 'E2E Place, Johannesburg', center: place }],
      },
    }),
  );
  await search(page, 'e2e place');
  await page.getByRole('option', { name: 'E2E Place, Johannesburg' }).click();
  await page.waitForFunction((at) => {
    const c = window.__map!.getCenter();
    return !window.__map!.isMoving() && Math.abs(c.lng - at[0]) < 0.0005 && Math.abs(c.lat - at[1]) < 0.0005;
  }, place);
});

test('maximum fare and operating now filter the routes', async ({ page }) => {
  await expectShown(page, [fx.routeA, fx.routeB]);

  await page.getByRole('button', { name: 'Filters' }).click();
  const panel = page.getByRole('dialog', { name: 'Filters' });
  await panel.getByLabel('Maximum fare (rand)').fill('20');
  await expectShown(page, [fx.routeA]); // R15 stays, R30 goes
  await panel.getByLabel('Maximum fare (rand)').fill('');
  await expectShown(page, [fx.routeA, fx.routeB]);

  await panel.getByLabel('Operating now').check();
  await expectShown(page, [fx.routeA]); // B starts in two hours
  await panel.getByRole('button', { name: 'Show routes' }).click();
  await expect(page.getByRole('button', { name: 'Filters (1)' })).toBeVisible();
  await expect(page.getByText(/\d+ running now · \d+ with unknown hours/)).toBeVisible();

  await page.getByRole('button', { name: 'Filters (1)' }).click();
  await panel.getByRole('button', { name: 'Clear filters' }).click();
  await expectShown(page, [fx.routeA, fx.routeB]);
});
