/**
 * Renders the responsive platform-admin shell header and mobile navigation drawer.
 *
 * @remarks
 * The platform-scope indicator is always visible and cannot be dismissed. Mobile navigation
 * uses the same permission-filtered inventory as desktop navigation.
 */

import { Menu } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@spareparts/ui/components/ui/sheet';

import { AdminSidebarNav } from './admin-sidebar-nav';
import { PlatformScopeBadge } from './platform-scope-badge';

/**
 * Properties for the admin shell header.
 */
export interface AdminShellHeaderProps {
  /** Exact backend-provided permission identifiers for the current user. */
  permissions?: readonly string[] | ReadonlySet<string>;
  /** Whether access is still being resolved. */
  isNavigationLoading?: boolean;
  /** Safe explanatory message displayed when no navigation sections are accessible. */
  navigationEmptyMessage?: string;
}

/**
 * Renders the sticky shell header with mobile navigation access and permanent scope disclosure.
 *
 * @param props - Component props.
 * @param props.permissions - Exact backend-provided permission identifiers for the current user.
 * @param props.isNavigationLoading - Whether access is still being resolved.
 * @param props.navigationEmptyMessage - Safe message displayed when no sections are accessible.
 * @returns The responsive admin shell header.
 */
export function AdminShellHeader({
  permissions,
  isNavigationLoading = false,
  navigationEmptyMessage,
}: AdminShellHeaderProps) {
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const desktopMedia = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => {
      if (desktopMedia.matches) setMobileNavigationOpen(false);
    };
    closeOnDesktop();
    desktopMedia.addEventListener('change', closeOnDesktop);
    return () => desktopMedia.removeEventListener('change', closeOnDesktop);
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur supports-backdrop-filter:bg-background/75">
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
        <Sheet open={mobileNavigationOpen} onOpenChange={setMobileNavigationOpen}>
          <SheetTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Open navigation"
              className="size-11 lg:hidden"
            >
              <Menu aria-hidden="true" className="size-5" />
            </Button>
          </SheetTrigger>
          <SheetContent
            side="left"
            className="w-[min(22rem,88vw)] gap-0 p-0 [&>button]:flex [&>button]:size-11 [&>button]:items-center [&>button]:justify-center"
          >
            <SheetHeader className="border-b border-border p-4 pr-16 text-left">
              <SheetTitle>Platform administration</SheetTitle>
              <SheetDescription>Navigate platform-scope operational areas.</SheetDescription>
              <div className="pt-2">
                <PlatformScopeBadge />
              </div>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
              <AdminSidebarNav
                permissions={permissions}
                isLoading={isNavigationLoading}
                emptyMessage={navigationEmptyMessage}
                onNavigate={() => setMobileNavigationOpen(false)}
              />
            </div>
          </SheetContent>
        </Sheet>

        <Link
          to="/"
          className="min-w-0 rounded-md text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:hidden"
        >
          <span className="sm:hidden">Admin</span>
          <span className="hidden sm:inline">Platform administration</span>
        </Link>
        <div className="hidden min-w-0 text-sm text-muted-foreground lg:block">
          Operational workspace
        </div>

        <div className="ml-auto flex min-w-0 items-center gap-2">
          <PlatformScopeBadge />
        </div>
      </div>
    </header>
  );
}
