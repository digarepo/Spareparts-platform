import { Link, Outlet, useNavigation } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ShoppingCart, UserRound } from 'lucide-react';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Button } from '@spareparts/ui/components/ui/button';

import { useCart } from '../lib/cart';
import { useCustomer } from '../lib/auth/customer-context';
import { fetchCustomerProfile } from '../lib/customer/customer-client';
import { queryKeys } from '../lib/query/keys';
import { signInPathFor } from '../features/account/auth-navigation';
import { ROUTES, STOREFRONT_ROUTE_INVENTORY } from './nav';
import { VehicleSelector } from '../features/fitment/vehicle-selector';
import { SearchBox } from './search-box';
import { ThemeToggle } from '@spareparts/ui/components/theme-toggle';
import { BrandMark } from './brand-mark';

const actionLinkClass = 'min-h-11 px-3 text-sm sm:min-h-10';

/** Customer storefront shell with commerce-first navigation, account access, and support footer. */
export default function StorefrontShell() {
  const { itemCount } = useCart();
  const { isAuthenticated, session } = useCustomer();
  const profileQuery = useQuery({
    queryKey: queryKeys.customerProfile(session?.accountId ?? 'me'),
    enabled: isAuthenticated,
    queryFn: ({ signal }) => fetchCustomerProfile(signal),
  });
  const firstName = profileQuery.data?.profile?.displayName?.trim().split(/\s+/)[0];
  const accountLabel = isAuthenticated ? firstName || 'Account' : 'Sign in';
  const accountAriaLabel = isAuthenticated && firstName ? `${firstName}, account` : accountLabel;
  const navigation = useNavigation();
  const footerLinks = STOREFRONT_ROUTE_INVENTORY.filter((route) => route.navigation === 'footer');

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-md"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b bg-surface-elevated/95 backdrop-blur supports-[backdrop-filter]:bg-surface-elevated/85">
        <div className="container mx-auto grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-2 sm:px-6 lg:px-8">
          <Link
            to={ROUTES.home}
            aria-label="LeMekina home"
            className="rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <BrandMark />
          </Link>

          <div className="order-3 col-span-3 sm:order-2 sm:col-span-1 sm:px-4 lg:px-8">
            <SearchBox />
          </div>

          <nav
            aria-label="Storefront"
            className="order-2 col-start-3 flex items-center gap-1 sm:order-3"
          >
            <Button asChild variant="ghost" className={actionLinkClass}>
              <Link
                to={isAuthenticated ? ROUTES.account : signInPathFor()}
                aria-label={accountAriaLabel}
              >
                <UserRound className="size-4" aria-hidden />
                <span className="hidden max-w-32 truncate md:inline">{accountLabel}</span>
              </Link>
            </Button>
            <Button asChild variant="ghost" className={`relative ${actionLinkClass}`}>
              <Link to={ROUTES.cart} aria-label={`Cart, ${itemCount} items`}>
                <ShoppingCart className="size-4" aria-hidden />
                <span className="hidden md:inline">Cart</span>
                {itemCount > 0 && (
                  <Badge className="absolute right-0 top-0 h-5 min-w-5 rounded-full px-1 text-[0.625rem]">
                    {itemCount}
                  </Badge>
                )}
              </Link>
            </Button>
            <VehicleSelector />
            <ThemeToggle />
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

      <main id="main-content" className="container mx-auto w-full flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <Outlet />
      </main>

      <footer className="border-t bg-surface-elevated">
        <div className="container mx-auto grid gap-8 px-4 py-10 sm:grid-cols-2 sm:px-6 lg:grid-cols-4 lg:px-8">
          <div className="space-y-2">
            <Link
              to={ROUTES.home}
              aria-label="LeMekina home"
              className="inline-flex rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <BrandMark size="sm" />
            </Link>
            <p className="max-w-xs text-sm text-muted-foreground">
              Automotive parts from verified sellers, with clear prices and explicit order
              confirmation.
            </p>
          </div>
          <nav aria-label="Shop" className="space-y-2 text-sm">
            <p className="font-medium text-foreground">Shop</p>
            <div className="grid gap-2 text-muted-foreground">
              <Link to={ROUTES.home} className="py-1 hover:text-foreground">
                Home
              </Link>
              <Link to={ROUTES.search} className="py-1 hover:text-foreground">
                Search parts
              </Link>
              <Link to={ROUTES.cart} className="py-1 hover:text-foreground">
                Cart
              </Link>
            </div>
          </nav>
          <nav aria-label="Account" className="space-y-2 text-sm">
            <p className="font-medium text-foreground">Account</p>
            <div className="grid gap-2 text-muted-foreground">
              <Link
                to={isAuthenticated ? ROUTES.account : signInPathFor()}
                className="py-1 hover:text-foreground"
              >
                {isAuthenticated ? 'Account' : 'Sign in'}
              </Link>
              {!isAuthenticated && (
                <Link to={ROUTES.signUp} className="py-1 hover:text-foreground">
                  Create account
                </Link>
              )}
              <Link to={ROUTES.orders} className="py-1 hover:text-foreground">
                Orders
              </Link>
              <Link to={ROUTES.notifications} className="py-1 hover:text-foreground">
                Notifications
              </Link>
            </div>
          </nav>
          <nav aria-label="Support" className="space-y-2 text-sm">
            <p className="font-medium text-foreground">Support</p>
            <div className="grid gap-2 text-muted-foreground">
              {footerLinks.map((route) => (
                <Link key={route.id} to={route.path} className="py-1 hover:text-foreground">
                  {route.title}
                </Link>
              ))}
            </div>
          </nav>
        </div>
        <div className="border-t">
          <div className="container mx-auto flex flex-col gap-1 px-4 py-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
            <p>LeMekina marketplace</p>
            <p>Prices include VAT where applicable.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
