import { defineConfig, devices } from '@playwright/test';

/**
 * P06 visual-consistency evidence harness. Runs against dedicated dev
 * instances on alternate ports because the standard ports belong to
 * unrelated project worktrees that must not be disturbed. Chromium and
 * WebKit engines both execute the matrix per the release one blueprint.
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'merchant-chromium',
      testMatch: 'merchant/visual-consistency.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3102' },
    },
    {
      name: 'merchant-webkit',
      testMatch: 'merchant/visual-consistency.spec.ts',
      use: { ...devices['Desktop Safari'], baseURL: 'http://localhost:3102' },
    },
  ],
});
