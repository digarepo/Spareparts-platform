import { Links, Meta, Outlet, Scripts, ScrollRestoration } from 'react-router';

import { useEffect } from 'react';
import type { Route } from './+types/root';
import './app.css';
import { ThemeProvider } from '@spareparts/ui/providers/theme-provider';
import { OfflineBanner } from '@spareparts/ui/components/ui/offline-banner';
import { Toaster } from '@spareparts/ui/components/ui/sonner';
import { UIConfigProvider } from '@spareparts/ui/providers/ui-config-provider';
import { MerchantAuthProvider } from './lib/auth';
import { MerchantQueryProvider } from './lib/query';
import { MerchantRouteErrorBoundary } from './components/states/merchant-route-error-boundary';

/**
 * Defines font stylesheet and preconnect links for the admin application document.
 *
 * @returns React Router link descriptors for the root document.
 */
export const links: Route.LinksFunction = () => [
  { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
  {
    rel: 'preconnect',
    href: 'https://fonts.gstatic.com',
    crossOrigin: 'anonymous',
  },
  {
    rel: 'stylesheet',
    href: 'https://fonts.googleapis.com/css2?family=Inter:ital,opsz,wght@0,14..32,100..900;1,14..32,100..900&display=swap',
  },
  { rel: 'icon', href: '/favicon.ico', sizes: 'any' },
  { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
  { rel: 'icon', href: '/icons/favicon-32.png', type: 'image/png', sizes: '32x32' },
  { rel: 'icon', href: '/icons/favicon-48.png', type: 'image/png', sizes: '48x48' },
  { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png', sizes: '180x180' },
  { rel: 'manifest', href: '/manifest.webmanifest' },
];

/**
 * Provides the HTML document and global client-side providers for the admin SPA.
 *
 * @param props - Layout props.
 * @param props.children - React Router route content rendered inside global providers.
 * @returns The root HTML document structure.
 *
 * @remarks
 * Stream and theme bootstrap scripts run before hydration so legacy browser support and
 * color-theme selection do not depend on React first mounting.
 */
export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="LeMekina" />
        <meta name="theme-color" content="#0a1628" />
        <script src="/web-streams-polyfill.js" />
        <script src="/streams-activate.js" />
        <script src="/theme-init.js" />
        <Meta />
        <Links />
      </head>
      <body>
        <UIConfigProvider style="mira">
          <ThemeProvider defaultTheme="system">
            <MerchantQueryProvider>
              <MerchantAuthProvider>{children}</MerchantAuthProvider>
            </MerchantQueryProvider>
            <Toaster position="bottom-right" />
          </ThemeProvider>
        </UIConfigProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

/**
 * Renders every admin route inside the shared responsive application shell.
 *
 * @returns The admin shell containing the current React Router outlet.
 */
export default function App() {
  useEffect(() => {
    // Register the minimal push service worker early. It performs no fetch
    // caching, so no asset or API cache behavior changes; enrollment itself
    // stays strictly opt-in through the notification preferences surface.
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
    }
  }, []);
  return (
    <>
      <OfflineBanner />
      <Outlet />
    </>
  );
}

/**
 * Renders the safe root error state for unhandled admin application failures.
 *
 * @param props - React Router error-boundary props.
 * @param props.error - The unhandled root route or rendering error.
 * @returns The normalized administrative error state.
 */
export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <MerchantRouteErrorBoundary error={error} />;
}
