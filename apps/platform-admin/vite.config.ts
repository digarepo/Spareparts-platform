import { reactRouter } from '@react-router/dev/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type PluginOption } from 'vite';
import tsconfigPaths from 'vite-tsconfig-paths';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';

export default defineConfig({
  server: { port: 3003 },
  plugins: [
    tailwindcss() as PluginOption,
    ...(process.env.VITEST ? [] : [reactRouter() as PluginOption]),
    tsconfigPaths() as PluginOption,
    nxReadySignal(),
  ],
});
