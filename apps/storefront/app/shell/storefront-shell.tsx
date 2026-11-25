import { Link, Outlet, useNavigation } from 'react-router';
import { ShoppingCart, User } from 'lucide-react';

import { useCart } from '../lib/cart';
import { useCustomer } from '../lib/auth/customer-context';
import { ROUTES } from './nav';
import { SearchBox } from './search-box';

/**
 * Storefront app shell (STOREUI12-021/022).
 *
 * @remarks
 * Header: brand, search entry, cart count, account entry.
 * Cart badge is informational intent count, never an order count.
 */
export default function StorefrontShell() {
  const { itemCount } = useCart();
  const { isAuthenticated } = useCustomer();
  const navigation = useNavigation();
  const isNavigating = navigation.state !== 'idle';

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 px-4 py-2 sm:h-14 sm:flex-nowrap sm:py-0">
          <Link
            to={ROUTES.home}
            className="text-base font-semibold tracking-tight text-foreground"
          >
            Spareparts
          </Link>

          <nav className="ml-auto flex items-center gap-1 sm:order-3">
            <Link
              to={ROUTES.account}
              className="inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm text-foreground hover:bg-accent"
            >
              <User className="size-4" aria-hidden />
              <span className="hidden sm:inline">
                {isAuthenticated ? 'Account' : 'Sign in'}
              </span>
            </Link>
            <Link
              to={ROUTES.cart}
              className="relative inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm text-foreground hover:bg-accent"
              aria-label={`Cart, ${itemCount} items`}
            >
              <ShoppingCart className="size-4" aria-hidden />
              <span className="hidden sm:inline">Cart</span>
              {itemCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-medium text-primary-foreground">
                  {itemCount}
                </span>
              )}
            </Link>
          </nav>

          {/* Search takes the full second row on mobile, inline on sm+ */}
          <div className="order-3 w-full sm:order-2 sm:w-auto sm:flex-1">
            <SearchBox />
          </div>
        </div>
        {isNavigating && (
          <div
            className="h-0.5 animate-pulse bg-primary/60"
            role="progressbar"
            aria-label="Loading"
          />
        )}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Outlet />
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>Spareparts — automotive parts marketplace</p>
          <nav aria-label="Footer" className="flex items-center gap-4">
            <Link to={ROUTES.account} className="hover:text-foreground">
              Account
            </Link>
            <Link to={ROUTES.orders} className="hover:text-foreground">
              Orders
            </Link>
            <Link to={ROUTES.notifications} className="hover:text-foreground">
              Notifications
            </Link>
          </nav>
          <p>Prices include VAT where applicable.</p>
        </div>
      </footer>
    </div>
  );
}
