import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const observabilitySrc = fileURLToPath(
  new URL('../../packages/observability/src/index.ts', import.meta.url),
);

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
  },
  resolve: {
    alias: {
      '@spareparts/contracts/search': fileURLToPath(
        new URL('../../packages/contracts/src/search/index.ts', import.meta.url),
      ),
      '@spareparts/observability': observabilitySrc,
      '@spareparts/search-infrastructure': fileURLToPath(
        new URL('../../packages/infra/search/src/index.ts', import.meta.url),
      ),
    },
  },
});
