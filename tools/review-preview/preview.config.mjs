// Vite preview config for the Cloudflare-tunnel merchant UI review.
// Mirrors apps/merchant-dashboard/vite.config.ts: same /api proxy rewrite to
// the local API. Headers match the app's production nginx surface (no CSP):
// the SPA-mode build/client/index.html bootstraps via inline module scripts,
// which the dev-server CSP (script-src 'self') would block.
//
// The named review hostname arrives through REVIEW_HOST so it is never
// hardcoded into source control history beyond this review tooling.

const headers = {
  'X-Content-Type-Options': 'nosniff',
  // SAMEORIGIN (not DENY) so the preview-only /__review harness can frame the
  // app same-origin. Production nginx policy is unaffected.
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const reviewHost = process.env.REVIEW_HOST || 'review-merchant.lemekina.et';

// vite preview's SPA fallback otherwise swallows the extensionless harness
// path before sirv can serve the directory index. Redirect it explicitly so
// both /__review and /__review/ reach the harness.
const reviewHarnessSlash = {
  name: 'review-harness-slash',
  configurePreviewServer(server) {
    server.middlewares.use((req, res, next) => {
      if ((req.url || '').split('?')[0] === '/__review') {
        res.statusCode = 301;
        res.setHeader('Location', '/__review/');
        res.end();
        return;
      }
      next();
    });
  },
};

export default {
  plugins: [reviewHarnessSlash],
  preview: {
    host: true,
    port: 3401,
    // Named review host only; no wildcard. Required for vite preview to
    // serve requests bearing the review Host header.
    allowedHosts: [reviewHost, 'localhost', '127.0.0.1'],
    headers,
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:3400',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
};
