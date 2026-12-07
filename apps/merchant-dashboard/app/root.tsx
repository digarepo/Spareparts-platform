import { Links, Meta, Outlet, Scripts, ScrollRestoration } from 'react-router';

import type { Route } from './+types/root';
import './app.css';
import { ThemeProvider } from '@spareparts/ui/providers/theme-provider';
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
        <script src="/web-streams-polyfill.js" />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{if((typeof TextEncoderStream==='undefined'||window.__webStreamsPolyfillActive===true)&&typeof TransformStream==='function'){window.TextEncoderStream=function(){var encoder=new TextEncoder();var transformer=new TransformStream({transform:function(chunk,controller){var encoded=encoder.encode(String(chunk));if(encoded.byteLength>0){controller.enqueue(encoded)}}});this.readable=transformer.readable;this.writable=transformer.writable};}}catch(error){}`,
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('ui-theme');if(t!=='light'&&t!=='dark'){t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.classList.add(t)}catch(e){}`,
          }}
        />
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
  return <Outlet />;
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
