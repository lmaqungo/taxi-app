import { defineConfig } from '@playwright/test';

const CI = Boolean(process.env['CI']);

/**
 * The drawing flow (M5) and browsing the map (M6, also on a phone) end to end: the real
 * api and database (with roads imported) behind the Vite dev server. The MapTiler map is replaced by a blank style
 * (e2e/helpers.ts), so no key is needed and the tests never depend on MapTiler.
 * Locally the tests reuse running servers (`pnpm dev`) and the installed Chrome.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  reporter: 'list',
  globalSetup: './e2e/setup.ts',
  globalTeardown: './e2e/teardown.ts',
  use: {
    baseURL: 'http://localhost:5173',
    storageState: 'playwright/.auth/user.json', // e2e/setup.ts
    trace: 'retain-on-failure',
    viewport: { width: 1280, height: 800 },
    // Local runs use the installed Chrome (no browser download); CI installs Chromium.
    ...(CI ? {} : { channel: 'chrome' }),
    // MapLibre needs WebGL; headless browsers on CI have no GPU.
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  projects: [
    { name: 'desktop' },
    // A phone (touch, narrow screen) for browsing the map (M6 done-when: mobile and desktop).
    {
      name: 'mobile',
      testMatch: 'browse.spec.ts',
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @taxi/api start',
      url: 'http://localhost:3000/api/health',
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @taxi/web dev',
      url: 'http://localhost:5173',
      reuseExistingServer: !CI,
      timeout: 120_000,
      // Any value: the map style requests are stubbed.
      env: { VITE_MAPTILER_KEY: process.env['VITE_MAPTILER_KEY'] ?? 'e2e-blank-map' },
    },
  ],
});
