/**
 * Renders the responsive merchant-dashboard shell header.
 *
 * @remarks
 * The platform-scope indicator is always visible and cannot be dismissed. Navigation opening,
 * closing, and desktop collapse behavior are controlled by the shared shadcn sidebar provider.
 */

import { Link } from 'react-router';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { SidebarTrigger } from '@spareparts/ui/components/ui/sidebar';
import { ThemeToggle } from '@spareparts/ui/components/theme-toggle';

import { isAdminDevPreviewUser, useMerchantAuth } from '../../lib/auth';
import { MerchantNotificationBell } from './merchant-notification-bell';
import { MerchantUserMenu } from './merchant-user-menu';
import { TenantScopeBadge } from './tenant-scope-badge';

/**
 * Renders the sticky shell header with sidebar control and permanent scope disclosure.
 *
 * @returns The responsive admin shell header.
 */
export function MerchantShellHeader() {
  const { state } = useMerchantAuth();
  const isPreviewUser = state.status === 'authenticated' && isAdminDevPreviewUser(state.user);

  return (
    <header className="sticky top-0 z-40 border-b lg:rounded-t-xl border-border bg-background/90 backdrop-blur supports-backdrop-filter:bg-background/75">
      <div className="flex h-14 items-center gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
        <SidebarTrigger aria-label="Toggle navigation" className="size-11 sm:size-8" />

        <Link
          to="/"
          className="min-w-0 rounded-md text-xs font-semibold outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:hidden"
        >
          <span className="sm:hidden">Merchant</span>
          <span className="hidden sm:inline">Merchant workspace</span>
        </Link>
        <div className="hidden min-w-0 text-xs text-muted-foreground lg:block">
          Store operations
        </div>

        <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
          {isPreviewUser ? (
            <Badge
              variant="outline"
              className="h-6 px-2 text-[0.625rem] font-medium whitespace-nowrap"
            >
              UI preview
            </Badge>
          ) : null}
          <TenantScopeBadge />
          <MerchantNotificationBell />
          <ThemeToggle className="size-11 sm:size-8" />
          <MerchantUserMenu />
        </div>
      </div>
    </header>
  );
}
