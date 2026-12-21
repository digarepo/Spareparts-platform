import { defineConfig, devices } from '@playwright/test';

/**
 * Production-shaped acceptance harness.
 *
 * Unlike playwright.config.ts this file never boots vite dev servers. It is
 * driven by tooling/verify-production-media.mjs, which builds production
 * images, starts the deployment reverse-proxy topology, provisions a
 * disposable database, seeds explicit fixtures, and then runs this config.
 */
const httpsPort = process.env.PRODUCTION_ACCEPTANCE_HTTPS_PORT ?? '18443';
const storefrontHost = process.env.PRODUCTION_ACCEPTANCE_STOREFRONT_HOST ?? 'shop.diga.lan';
const apiHost = process.env.PRODUCTION_ACCEPTANCE_API_HOST ?? 'api.diga.lan';
const merchantHost = process.env.PRODUCTION_ACCEPTANCE_MERCHANT_HOST ?? 'merchant.diga.lan';
const edgeAddress = process.env.PRODUCTION_ACCEPTANCE_EDGE_ADDRESS ?? '127.0.0.1';

export const merchantBaseURL = `https://${merchantHost}:${httpsPort}`;

export default defineConfig({
  testDir: './e2e/production',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    ignoreHTTPSErrors: true,
    launchOptions: {
      args: [
        `--host-resolver-rules=MAP ${storefrontHost} ${edgeAddress},MAP ${apiHost} ${edgeAddress},MAP ${merchantHost} ${edgeAddress}`,
      ],
    },
  },
  projects: [
    {
      name: 'chromium-production',
      testMatch: '**/*.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        baseURL: `https://${storefrontHost}:${httpsPort}`,
      },
    },
  ],
});
