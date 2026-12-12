import {
  data,
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from 'react-router';

import type { Route } from './+types/root';
import './app.css';
import { documentSecurityHeaders } from '@spareparts/ui/lib/security-headers';
import { Toaster } from '@spareparts/ui/components/ui/sonner';
import { ThemeProvider } from '@spareparts/ui/providers/theme-provider';
import { UIConfigProvider } from '@spareparts/ui/providers/ui-config-provider';
import { StorefrontQueryProvider } from './lib/query';
import { CustomerProvider } from './lib/auth/customer-context';
import { CartProvider } from './lib/cart';
import { VehicleSelectionProvider } from './features/fitment/vehicle-selection-provider';
import { GuestConversionEffects } from './lib/customer/guest-conversion-effects';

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
];

/**
 * Applies the shared baseline security headers (SEC13-002) to document
 * and data responses. The CSP carries no inline-script exception; pre-paint
 * bootstrap scripts are static files under `public/`.
 */
export function loader({ request }: Route.LoaderArgs) {
  const headers = { ...documentSecurityHeaders(request.url) };
  // The CSP is owned by entry.server.tsx: script-src carries a per-request
  // nonce because React Router hydration requires inline bootstrap scripts.
  delete headers['Content-Security-Policy'];
  return data(null, { headers });
}

export const headers: Route.HeadersFunction = ({ loaderHeaders }) => loaderHeaders;

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <script src="/theme-init.js" />
        <Meta />
        <Links />
      </head>
      <body>
        <UIConfigProvider style="mira">
          <ThemeProvider defaultTheme="system">
            <StorefrontQueryProvider>
              <CustomerProvider>
                <CartProvider>
                  <VehicleSelectionProvider>
                    <GuestConversionEffects />
                    {children}
                  </VehicleSelectionProvider>
                </CartProvider>
              </CustomerProvider>
            </StorefrontQueryProvider>
            <Toaster position="bottom-right" />
          </ThemeProvider>
        </UIConfigProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = 'Oops!';
  let details = 'An unexpected error occurred.';
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? '404' : 'Error';
    details =
      error.status === 404 ? 'The requested page could not be found.' : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="pt-16 p-4 container mx-auto">
      <h1>{message}</h1>
      <p>{details}</p>
      {stack && (
        <pre className="w-full p-4 overflow-x-auto">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
