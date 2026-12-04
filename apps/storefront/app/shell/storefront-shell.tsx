import { Link, Outlet, useNavigation } from 'react-router';
import { Moon, ShoppingCart, Sun, UserRound } from 'lucide-react';
import { Badge, Button, useTheme } from '@spareparts/ui';

import { useCart } from '../lib/cart';
import { useCustomer } from '../lib/auth/customer-context';
import { ROUTES, STOREFRONT_ROUTE_INVENTORY } from './nav';
import { SearchBox } from './search-box';

/** Responsive customer storefront shell (STOREUI12-021). */
export default function StorefrontShell() {
  const { itemCount } = useCart();
  const { isAuthenticated } = useCustomer();
  const navigation = useNavigation();
  const { theme, setTheme } = useTheme();
  const footerLinks = STOREFRONT_ROUTE_INVENTORY.filter((route) => route.navigation === 'footer');

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-md"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto grid container grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-2 sm:px-6 lg:px-8">
          <Link to={ROUTES.home} className="text-lg font-semibold tracking-tight">
            Spareparts
          </Link>
          <div className="order-3 col-span-3 sm:order-2 sm:col-span-1 sm:px-4">
            <SearchBox />
          </div>
          <nav
            aria-label="Storefront"
            className="order-2 col-start-3 flex items-center gap-1 sm:order-3"
          >
            <Link
              to={ROUTES.account}
              className="inline-flex h-11 items-center gap-2 rounded-md px-3 text-sm font-medium hover:bg-accent sm:h-9"
            >
              <UserRound className="size-4" aria-hidden />
              <span className="hidden md:inline">{isAuthenticated ? 'Account' : 'Sign in'}</span>
            </Link>
            <Link
              to={ROUTES.cart}
              aria-label={`Cart, ${itemCount} items`}
              className="relative inline-flex h-11 items-center gap-2 rounded-md px-3 text-sm font-medium hover:bg-accent sm:h-9"
            >
              <ShoppingCart className="size-4" aria-hidden />
              <span className="hidden md:inline">Cart</span>
              {itemCount > 0 && (
                <Badge className="absolute right-0 top-0 h-5 min-w-5 rounded-full px-1 text-[0.625rem]">
                  {itemCount}
                </Badge>
              )}
            </Link>
          </nav>
        </div>
        {navigation.state !== 'idle' && (
          <div
            role="progressbar"
            aria-label="Loading page"
            className="h-0.5 animate-pulse bg-primary"
          />
        )}
      </header>
      <main id="main-content" className="mx-auto w-full container flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <Outlet />
      </main>
      <footer className="border-t">
        <div className="mx-auto grid container gap-4 px-4 py-8 text-sm text-muted-foreground sm:grid-cols-3 sm:px-6 lg:px-8">
          <p>Spareparts, automotive parts marketplace</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-4 gap-y-2 sm:justify-center">
            {footerLinks.map((route) => (
              <Link key={route.id} to={route.path} className="hover:text-foreground">
                {route.title}
              </Link>
            ))}
            <Link to={ROUTES.orders} className="hover:text-foreground">
              Orders
            </Link>
          </nav>
          <p className="sm:text-right">Prices include VAT where applicable.</p>
        </div>
      </footer>
    </div>
  );
}
