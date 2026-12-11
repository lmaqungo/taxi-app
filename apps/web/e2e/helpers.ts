import { expect, type Page } from '@playwright/test';
import type { LngLat } from '@taxi/shared';

/** Test users' email domain; e2e/teardown.ts deletes them with what they made. Keep in step with apps/api/scripts/e2e-cleanup.ts. */
export const E2E_DOMAIN = '@e2e.invalid';
export const ORIGIN = 'http://localhost:5173';
/** The signed-in session of the run's user (e2e/setup.ts). Git-ignored. */
export const AUTH_STATE = 'playwright/.auth/user.json';
/** The signed-in session of a second user, who votes on the first user's routes (e2e/setup.ts). Git-ignored. */
export const VOTER_STATE = 'playwright/.auth/voter.json';
/** The rank and routes e2e/setup.ts made for the browse tests. Git-ignored. */
export const BROWSE_FIXTURE = 'playwright/.auth/browse.json';

export interface BrowseFixture {
  /** A word in every fixture name, unique to the run. */
  tag: string;
  rankId: string;
  rankName: string;
  /** Roadside to roadside along Albertina Sisulu Road: R15, running now. */
  routeA: string;
  /** From the rank, east along the M2: R30, starts in two hours. */
  routeB: string;
}

/** An empty map style: no tiles, so the tests need no MapTiler key and never call MapTiler. */
const BLANK_STYLE = {
  version: 8,
  name: 'blank',
  glyphs: 'https://api.maptiler.com/fonts/{fontstack}/{range}.pbf',
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f2efe9' } }],
};

interface MapHandle {
  loaded(): boolean;
  jumpTo(options: { center: LngLat; zoom: number }): void;
  project(at: LngLat): { x: number; y: number };
  getCanvas(): HTMLCanvasElement;
  areTilesLoaded(): boolean;
  isMoving(): boolean;
  queryRenderedFeatures(options: { layers: string[] }): unknown[];
  getCenter(): { lng: number; lat: number };
  getFilter(layer: string): unknown;
}
declare global {
  interface Window {
    /** Set by MapView in development builds. */
    __map?: MapHandle;
  }
}

/** Creates a rank through the api, as the signed-in user. */
export async function createRank(page: Page, name: string, location: LngLat): Promise<string> {
  const res = await page.request.post('/api/ranks', {
    headers: { Origin: ORIGIN },
    data: { name, location, confirmDuplicate: true },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { rankId: string }).rankId;
}

/** Opens the map with the blank style, centred on `center`, and waits until it is ready. */
export async function openMap(page: Page, center: LngLat, zoom: number): Promise<void> {
  await page.route('https://api.maptiler.com/maps/**', (route) => route.fulfill({ json: BLANK_STYLE }));
  await page.route('https://api.maptiler.com/fonts/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  await page.waitForFunction(() => window.__map?.loaded() === true);
  await page.evaluate(({ center, zoom }) => window.__map!.jumpTo({ center, zoom }), { center, zoom });
  await page.waitForFunction(() => !window.__map!.isMoving());
}

/** Clicks the map at a position. */
export async function clickAt(page: Page, at: LngLat): Promise<void> {
  const { x, y } = await page.evaluate((at) => {
    const map = window.__map!;
    const p = map.project(at);
    const r = map.getCanvas().getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }, at);
  await page.mouse.click(x, y);
}

/** Opens the drawing toolbar and selects Add dots, waiting until map taps go to the dots. */
export async function startAddingDots(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add to the map' }).click();
  await page.getByRole('button', { name: 'Add dots' }).click();
  await expect(page.getByRole('button', { name: 'Add dots' })).toHaveAttribute('aria-pressed', 'true');
  // The map container gets `placing` once the tool's tap handler is attached.
  await page.waitForFunction(() => window.__map!.getCanvas().closest('.placing') !== null);
}
