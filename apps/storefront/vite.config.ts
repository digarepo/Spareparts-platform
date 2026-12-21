import { reactRouter } from '@react-router/dev/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type PluginOption } from 'vite';
import tsconfigPaths from 'vite-tsconfig-paths';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';

export default defineConfig({
  server: {
    host: true,
    port: 3001,
    // Mirrors the production reverse-proxy topology (DEP153): `/api/*`
    // forwards to the API with the prefix stripped, so same-origin media and
    // API URLs resolve identically in development and production.
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  plugins: [
    tailwindcss() as PluginOption,
    reactRouter() as PluginOption,
    tsconfigPaths() as PluginOption,
    nxReadySignal(),
  ],
});
