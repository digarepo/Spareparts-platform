import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

// Set test environment variables. Provider selection is forced so local
// development credentials in the workspace .env cannot silently change the
// meaning of the payment test suites.
process.env.JWT_ACCESS_SECRET = 'test-secret-123';
process.env.JWT_REFRESH_SECRET = 'test-refresh-456';
process.env.PAYMENT_PROVIDER_DRIVER = 'sandbox';
process.env.PAYMENT_RETURN_ALLOWED_ORIGINS = 'https://storefront.example,http://localhost:5173';
// Web push activation is env-driven: a developer workspace with VAPID keys
// configured (required for browser evidence) would silently add push channel
// deliveries to every service constructed without an explicit transport,
// doubling fan-out counts in suites that never opted into channels. Force the
// channel off; channel coverage injects explicit recording transports.
process.env.WEB_PUSH_ENABLED = 'false';
process.env.SMS_FALLBACK_ENABLED = 'false';

import * as swc from '@swc/core';

export default defineConfig({
  plugins: [
    {
      // esbuild does not emit design:paramtypes metadata, which NestJS DI
      // requires to resolve constructor dependencies. Transform TypeScript
      // through @swc/core with legacy decorators + decorator metadata so
      // Test.createTestingModule() wires real providers/controllers.
      name: 'swc-nest-decorators',
      enforce: 'pre',
      async transform(code, id) {
        if (!id.endsWith('.ts') || id.includes('node_modules')) return null;
        const result = await swc.transform(code, {
          filename: id,
          sourceMaps: true,
          jsc: {
            parser: { syntax: 'typescript', decorators: true },
            transform: { legacyDecorator: true, decoratorMetadata: true },
            target: 'es2022',
            keepClassNames: true,
          },
          module: { type: 'es6' },
        });
        return { code: result.code, map: result.map };
      },
    },
  ],
  test: {
    globals: true,
    environment: 'node',
    // Spec files share the same test database and each performs global
    // truncation for isolation — parallel files would wipe each other's
    // fixtures mid-run. Serialize file execution.
    fileParallelism: false,
    testTimeout: 15_000,
    // Global disposable-database setup/truncation can exceed the small
    // default hook budget when uncached workspace builds run concurrently.
    hookTimeout: 30_000,
    include: ['**/*.spec.ts'],
    exclude: ['node_modules', 'dist'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['node_modules/', 'dist/', '**/*.spec.ts', '**/*.config.ts', '**/index.ts'],
    },
    setupFiles: ['./test/setup.ts'],
  },
  resolve: {
    alias: {
      '@spareparts/contracts': resolve(__dirname, '../../packages/contracts/src'),
      '@spareparts/observability': resolve(__dirname, '../../packages/observability/src'),
      '@spareparts/db': resolve(__dirname, '../../packages/db/src'),
      '@spareparts/domains/inventory': resolve(__dirname, '../../domains/inventory/src'),
      '@spareparts/domains/payments': resolve(__dirname, '../../domains/payments/src'),
      '@spareparts/domains/fulfillment': resolve(__dirname, '../../domains/fulfillment/src'),
      '@spareparts/domains/search': resolve(__dirname, '../../domains/search/src'),
      '@spareparts/search-infrastructure': resolve(__dirname, '../../packages/infra/search/src'),
      '@spareparts/domains': resolve(__dirname, '../../domains/inventory/src'),
      '@': resolve(__dirname, 'src'),
    },
  },
});
