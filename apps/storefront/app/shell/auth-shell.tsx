import { Link, Outlet } from 'react-router';

import { ROUTES } from './nav';
import { BrandMark } from './brand-mark';

/**
 * Focused account-access layout (STOREUI12-100).
 *
 * @remarks
 * Sign-in, registration, and credential-recovery pages render outside the
 * storefront shell on purpose: big-tech ecommerce practice (Amazon, eBay)
 * strips navigation, search, and merchandising from authentication so the
 * buyer faces exactly one task. A minimal brand mark returns home, and the
 * footer carries only trust links.
 */
export default function AuthShell() {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-md"
      >
        Skip to content
      </a>

      <header className="border-b border-border">
        <div className="container mx-auto flex items-center px-4 py-3 sm:px-6 lg:px-8">
          <Link
            to={ROUTES.home}
            aria-label="LeMekina home"
            className="rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <BrandMark />
          </Link>
        </div>
      </header>

      <main id="main-content" className="flex flex-1 flex-col">
        <Outlet />
      </main>

      <footer className="border-t border-border">
        <div className="container mx-auto flex flex-wrap items-center justify-center gap-x-6 px-4 py-4 sm:px-6 lg:px-8">
          <Link
            to={ROUTES.help}
            className="flex min-h-7 items-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            Help center
          </Link>
          <Link
            to={ROUTES.policies}
            className="flex min-h-7 items-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            Policies
          </Link>
        </div>
      </footer>
    </div>
  );
}
