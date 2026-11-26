import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const uiSrc = resolve(__dirname, '../../packages/ui/src');

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@spareparts\/ui$/, replacement: resolve(uiSrc, 'index.ts') },
      { find: /^@spareparts\/ui\/(.*)$/, replacement: `${uiSrc}/$1` },
    ],
  },
  test: {
    environment: 'node',
    include: ['app/**/*.spec.{ts,tsx}'],
    exclude: ['node_modules', 'build'],
  },
});
