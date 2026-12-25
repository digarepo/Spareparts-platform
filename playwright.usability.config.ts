import { defineConfig, devices } from '@playwright/test';

/**
 * W2.4 notification usability evidence harness against the dedicated dev
 * instances on alternate ports; standard ports belong to unrelated
 * project worktrees that must not be disturbed.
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
      testMatch: 'merchant/notification-usability.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3110' },
    },
    {
      name: 'merchant-webkit',
      testMatch: 'merchant/notification-usability.spec.ts',
      use: { ...devices['Desktop Safari'], baseURL: 'http://localhost:3110' },
    },
  ],
});
