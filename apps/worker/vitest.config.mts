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
      '@spareparts/observability': observabilitySrc,
    },
  },
});
