import { randomBytes } from 'node:crypto';
import { PassThrough } from 'node:stream';

import type { AppLoadContext, EntryContext } from 'react-router';
import { createReadableStreamFromReadable } from '@react-router/node';
import { ServerRouter } from 'react-router';
import { isbot } from 'isbot';
import type { RenderToPipeableStreamOptions } from 'react-dom/server';
import { renderToPipeableStream } from 'react-dom/server';

export const streamTimeout = 5_000;

/**
 * Nonced Content Security Policy for the SSR document response.
 *
 * React Router hydration requires inline bootstrap scripts, so a static
 * `script-src 'self'` policy renders every page dead. The nonce is generated
 * per request and threaded through `<ServerRouter>` and the stream options,
 * which cover the framework's hydration scripts; an attacker-injected
 * script cannot know the nonce. In development, `unsafe-inline` is added for
 * vite's fast-refresh preamble, which is not nonce-aware — production
 * responses never carry it.
 */
/**
 * Explicitly trusted external media origins (MEDIA_TRUSTED_ORIGINS,
 * comma-separated). Required only when object storage serves product media
 * from a dedicated S3/CDN origin: the filesystem provider emits same-origin
 * URLs, so no entry is needed for the standard deployment. Entries must be
 * bare http(s) origins (scheme, host, optional port) — wildcards, paths and
 * credential-bearing entries are rejected and dropped, which fails closed by
 * simply not widening the policy.
 */
function trustedMediaOrigins(): string[] {
  const raw = process.env.MEDIA_TRUSTED_ORIGINS;
  if (!raw?.trim()) return [];
  const origins: string[] = [];
  for (const entry of raw.split(',')) {
    const candidate = entry.trim();
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      const bareOrigin = (url.pathname === '/' || url.pathname === '') && !url.search && !url.hash;
      const cleanProtocol = url.protocol === 'https:' || url.protocol === 'http:';
      const noCredentials = !url.username && !url.password;
      const noWildcard = !url.hostname.includes('*');
      if (bareOrigin && cleanProtocol && noCredentials && noWildcard) {
        origins.push(url.origin);
      }
    } catch {
      // Not a valid URL: dropped, narrowing the policy rather than widening it.
    }
  }
  return origins;
}

export function contentSecurityPolicy(nonce: string): string {
  const isProduction = process.env.NODE_ENV === 'production';
  const scriptSrc = isProduction
    ? `script-src 'self' 'nonce-${nonce}'`
    : `script-src 'self' 'nonce-${nonce}' 'unsafe-inline'`;
  const mediaOrigins = trustedMediaOrigins().join(' ');
  const mediaOriginSuffix = mediaOrigins ? ` ${mediaOrigins}` : '';
  // connect-src keeps localhost allowances in development only, where API
  // calls are still made cross-origin to a loopback port. img-src needs no
  // loopback entry in ANY environment: product media reads are same-origin
  // proxy-relative everywhere (the vite dev proxy mirrors the production
  // reverse proxy), so the development image surface is identical to the
  // production one and regressions are browser-testable locally.
  const devConnectSources = isProduction ? '' : ' http://localhost:* ws://localhost:*';
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    `img-src 'self' data: blob:${mediaOriginSuffix}`,
    `media-src 'self'${mediaOriginSuffix}`,
    `connect-src 'self'${devConnectSources}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export default function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  routerContext: EntryContext,
  _loadContext: AppLoadContext,
) {
  if (request.method.toUpperCase() === 'HEAD') {
    return new Response(null, {
      status: responseStatusCode,
      headers: responseHeaders,
    });
  }

  const nonce = randomBytes(16).toString('base64');
  responseHeaders.set('Content-Security-Policy', contentSecurityPolicy(nonce));

  return new Promise((resolve, reject) => {
    let shellRendered = false;
    const userAgent = request.headers.get('user-agent');

    const readyOption: keyof RenderToPipeableStreamOptions =
      (userAgent && isbot(userAgent)) || routerContext.isSpaMode ? 'onAllReady' : 'onShellReady';

    const timeoutId: ReturnType<typeof setTimeout> | undefined = setTimeout(
      () => abort(),
      streamTimeout + 1000,
    );

    const { pipe, abort } = renderToPipeableStream(
      <ServerRouter context={routerContext} url={request.url} nonce={nonce} />,
      {
        nonce,
        [readyOption]() {
          shellRendered = true;
          const body = new PassThrough({
            final(callback) {
              clearTimeout(timeoutId);
              callback();
            },
          });
          const stream = createReadableStreamFromReadable(body);

          responseHeaders.set('Content-Type', 'text/html');

          pipe(body);

          resolve(
            new Response(stream, {
              headers: responseHeaders,
              status: responseStatusCode,
            }),
          );
        },
        onShellError(error: unknown) {
          reject(error);
        },
        onError(error: unknown) {
          responseStatusCode = 500;
          if (shellRendered) {
            console.error(error);
          }
        },
      },
    );
  });
}
