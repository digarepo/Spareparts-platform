import { defineConfig, devices } from '@playwright/test';

/**
 * Consolidated release verification browser config.
 *
 * The pinned dev topology ports (3001/3003) can be occupied by foreign
 * worktrees or unrelated projects on a multi-worktree machine. This config
 * boots this worktree's own servers on dedicated verification ports so the
 * release candidate itself is what gets exercised, never a foreign server.
 * Specs navigate relative paths through each project's baseURL; env-aware
 * specs receive the matching E2E_*_BASE variables from the shell.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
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
      name: 'storefront',
      testMatch: 'storefront/**/*.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3101' },
    },
    {
      name: 'merchant',
      testMatch: 'merchant/**/*.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3002' },
    },
    {
      name: 'admin',
      testMatch: 'admin/**/*.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3103' },
    },
  ],
  // No webServer boot: verification servers are started explicitly by the
  // release harness so their provenance is controlled and visible.
});
