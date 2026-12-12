/**
 * Shared security header policy for document responses (SEC13-002).
 *
 * @remarks
 * Applied through each app's root route `headers` export, covering SSR
 * documents and data responses. Static assets served by `react-router-serve`
 * have no app-level header hook, so deployments apply the same set at the
 * edge. The CSP deliberately has no inline-script exception: pre-paint
 * bootstrap scripts live as static files in each app's `public/` directory.
 */

const BASE_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/**
 * Builds the security headers for a document request.
 *
 * @param requestUrl - Absolute URL of the incoming request. Used to allow
 *   same-host API access (the platform API is served from the page hostname
 *   on a fixed port) and to emit HTTPS-only directives only on TLS responses.
 */
export function documentSecurityHeaders(requestUrl: string): Record<string, string> {
  let sameHostAnyPort = '';
  let isSecure = false;
  try {
    const origin = new URL(requestUrl);
    isSecure = origin.protocol === 'https:';
    sameHostAnyPort = `${origin.protocol}//${origin.hostname}:*`;
  } catch {
    // Invalid URL: the same-host allowance stays empty, restricting
    // connect-src to the strict default.
  }

  const apiSources = sameHostAnyPort ? ` ${sameHostAnyPort}` : '';
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    // React `style` props and runtime-injected component styles (Sonner,
    // Radix) require 'unsafe-inline' for styles; scripts have no exception.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    `img-src 'self' data: blob:${apiSources}`,
    `connect-src 'self'${apiSources}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    "worker-src 'self'",
  ];
  if (isSecure) {
    directives.push('upgrade-insecure-requests');
  }

  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    'Content-Security-Policy': directives.join('; '),
  };
  if (isSecure) {
    headers['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains';
  }
  return headers;
}
