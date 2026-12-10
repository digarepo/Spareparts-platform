import { reactRouter } from '@react-router/dev/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type PluginOption } from 'vite';
import tsconfigPaths from 'vite-tsconfig-paths';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';
import { documentSecurityHeaders } from '../../packages/ui/src/lib/security-headers';

export default defineConfig({
  server: {
    host: true,
    port: 3002,
    headers: documentSecurityHeaders('http://localhost:3002/'),
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  preview: {
    headers: documentSecurityHeaders('http://localhost:3002/'),
  },
  plugins: [
    tailwindcss() as PluginOption,
    ...(process.env.VITEST ? [] : [reactRouter() as PluginOption]),
    tsconfigPaths() as PluginOption,
    nxReadySignal(),
  ],
});
