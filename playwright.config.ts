import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright e2e harness (TEST14-060/061/062).
 *
 * Runs against the real applications and API. Either reuse already-running
 * dev servers (local development) or boot them (CI) — `reuseExistingServer`
 * covers both. The API requires the provisioned test/dev Postgres, Redis,
 * and seeded development fixtures (`npm run db:seed:fixtures`).
 */

const API_PORT = 3000;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'storefront',
      testMatch: 'storefront/**/*.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3001' },
    },
    {
      name: 'merchant',
      testMatch: 'merchant/**/*.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3002' },
    },
    {
      name: 'admin',
      testMatch: 'admin/**/*.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3003' },
    },
  ],
  webServer: [
    {
      command: 'npx nx run @spareparts/api:serve',
      port: API_PORT,
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: 'npx nx run @spareparts/storefront:dev',
      port: 3001,
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: 'npx nx run @spareparts/merchant-dashboard:dev',
      port: 3002,
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: 'npx nx run @spareparts/admin-panel:dev',
      port: 3003,
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
