/**
 * Composes the responsive platform-admin application shell.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** navigation visibility comes from backend-resolved permissions and the authoritative route inventory.
 * - **Invariants:** the scope indicator is always visible, navigation fails closed, and shell composition never fabricates access.
 */

import { PlatformMark } from '@spareparts/ui/components/ui/platform-mark';
import type { ReactNode } from 'react';
import { Link } from 'react-router';


import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarProvider,
  useSidebar,
} from '@spareparts/ui/components/ui/sidebar';

import { usePlatformAuth, type AdminAuthState } from '../../lib/auth';
import { AdminShellHeader } from './admin-shell-header';
import { AdminSidebarNav } from './admin-sidebar-nav';
import { PlatformScopeBadge } from './platform-scope-badge';

/**
 * Properties for the platform-admin application shell.
 */
export interface AdminAppShellProps {
  /** Route content rendered inside the shell's semantic main area. */
  children: ReactNode;
}

function permissionsForShell(state: AdminAuthState) {
  return state.status === 'authenticated' && state.user.scope === 'platform'
    ? state.user.permissions
    : undefined;
}

function emptyNavigationMessageFor(state: AdminAuthState): string {
  if (state.status === 'unauthenticated') {
    return 'Sign in to view accessible administration areas.';
  }
  if (state.status === 'unavailable') {
    return 'Navigation is unavailable while access cannot be verified.';
  }
  if (state.status === 'authenticated' && state.user.scope !== 'platform') {
    return 'Platform administration is not available for this account scope.';
  }
  return 'No accessible administration areas.';
}

function AdminSidebarBrand() {
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <Link
      to="/"
      onClick={() => {
        if (isMobile) setOpenMobile(false);
      }}
      className="flex min-h-11 min-w-0 lg:min-h-8 items-center gap-3 rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <PlatformMark size={28} className="shrink-0" />
      <span className="min-w-0">
        <span className="block truncate text-xs font-semibold">Platform administration</span>
        <span className="block truncate text-[0.625rem] text-muted-foreground">Control plane</span>
      </span>
    </Link>
  );
}

/**
 * Renders the shared shadcn sidebar, sticky header, and semantic content outlet for admin routes.
 *
 * @param props - Component props.
 * @param props.children - Route content rendered inside the shell's main area.
 * @returns The responsive platform-admin application shell.
 *
 * @remarks
 * Below the large breakpoint the shared sidebar primitive renders navigation in an accessible
 * modal sheet. From the large breakpoint upward it renders the standard collapsible desktop
 * sidebar while the header remains sticky.
 */
export function AdminAppShell({ children }: AdminAppShellProps) {
  const { state } = usePlatformAuth();
  const permissions = permissionsForShell(state);
  const isNavigationLoading = state.status === 'loading';
  const navigationEmptyMessage = emptyNavigationMessageFor(state);

  return (
    <SidebarProvider mobileBreakpoint={1024} className="bg-background text-foreground">
      <a
        href="#admin-main-content"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:ring-1 focus:ring-ring focus:outline-none"
      >
        Skip to main content
      </a>
      <Sidebar
        collapsible="offcanvas"
        variant="inset"
        mobileTitle="Platform administration navigation"
        mobileDescription="Navigate platform-scope operational areas."
      >
        <SidebarHeader className="min-h-16 justify-center border-b border-sidebar-border px-4 py-4 pr-14 lg:h-14 lg:py-0 lg:pr-4">
          <AdminSidebarBrand />
          <div className="space-y-2 pt-2 lg:hidden">
            <p className="text-xs text-muted-foreground">
              Navigate platform-scope operational areas.
            </p>
            <PlatformScopeBadge />
          </div>
        </SidebarHeader>
        <SidebarContent className="px-2 py-4">
          <AdminSidebarNav
            permissions={permissions}
            isLoading={isNavigationLoading}
            emptyMessage={navigationEmptyMessage}
          />
        </SidebarContent>
        <SidebarFooter className="border-t border-sidebar-border px-4 py-3">
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <PlatformMark size={16} />
            <span>LeMekina</span>
          </span>
        </SidebarFooter>
      </Sidebar>

      <div className="relative flex w-full min-w-0 flex-1 flex-col bg-background md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-sm md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2">
        <AdminShellHeader />
        <main
          id="admin-main-content"
          tabIndex={-1}
          className="flex min-w-0 flex-1 flex-col outline-none"
        >
          {children}
        </main>
      </div>
    </SidebarProvider>
  );
}
