/**
 * Composes the responsive merchant-dashboard application shell.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** navigation visibility comes from backend-resolved permissions and the authoritative route inventory.
 * - **Invariants:** the scope indicator is always visible, navigation fails closed, and shell composition never fabricates access.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';

import { useQuery } from '@tanstack/react-query';

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarProvider,
  useSidebar,
} from '@spareparts/ui/components/ui/sidebar';

import { useIsMobile } from '@spareparts/ui/hooks/use-mobile';

import { useMerchantAuth, type MerchantAuthState } from '../../lib/auth';
import { merchantSettingsQueryOptions } from '../../lib/settings';
import { MerchantShellHeader } from './merchant-shell-header';
import { PlatformMark } from '@spareparts/ui/components/ui/platform-mark';

import { MerchantSidebarNav } from './merchant-sidebar-nav';
import { MerchantMobileShell } from './merchant-mobile-shell';
import { restoreElementScroll } from '../../lib/scroll/restore-scroll';
import { TenantScopeBadge } from './tenant-scope-badge';

/**
 * Properties for the merchant-dashboard application shell.
 */
export interface MerchantAppShellProps {
  /** Route content rendered inside the shell's semantic main area. */
  children: ReactNode;
}

function permissionsForShell(state: MerchantAuthState) {
  return state.status === 'authenticated' && state.user.scope === 'tenant'
    ? state.user.permissions
    : undefined;
}

function emptyNavigationMessageFor(state: MerchantAuthState): string {
  if (state.status === 'unauthenticated') {
    return 'Sign in to view accessible store areas.';
  }
  if (state.status === 'unavailable') {
    return 'Navigation is unavailable while access cannot be verified.';
  }
  if (state.status === 'authenticated' && state.user.scope !== 'tenant') {
    return 'The store workspace is not available for this account scope.';
  }
  return 'No accessible store areas.';
}

/**
 * Derives one or two brand initials from the store display name.
 *
 * @remarks
 * Initials are the governed fallback whenever the tenant has no active logo
 * asset; the sidebar slot accepts either form without restructuring.
 */
function brandInitials(storeName?: string): string {
  if (!storeName) return 'S';
  const words = storeName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'S';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]!.charAt(0) + words[1]!.charAt(0)).toUpperCase();
}

function MerchantSidebarBrand({
  storeName,
  logoUrl,
}: {
  storeName?: string;
  logoUrl?: string | null;
}) {
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <Link
      to="/"
      onClick={() => {
        if (isMobile) setOpenMobile(false);
      }}
      className="flex min-h-11 min-w-0 lg:min-h-8 items-center gap-3 rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={storeName ? `${storeName} logo` : 'Store logo'}
          className="size-8 shrink-0 rounded-full border border-border bg-background object-cover"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-primary text-[0.6875rem] font-semibold tracking-wide text-primary-foreground"
        >
          {brandInitials(storeName)}
        </span>
      )}
      <span className="min-w-0">
        <span className="block truncate text-xs font-semibold" title={storeName}>
          {storeName ?? 'LeMekina'}
        </span>
        <span className="block truncate text-[0.625rem] text-muted-foreground">
          {storeName ? 'LeMekina merchant' : 'Merchant workspace'}
        </span>
      </span>
    </Link>
  );
}

/**
 * Renders the shared shadcn sidebar, sticky header, and semantic content outlet for admin routes.
 *
 * @param props - Component props.
 * @param props.children - Route content rendered inside the shell's main area.
 * @returns The responsive merchant-dashboard application shell.
 *
 * @remarks
 * Below the large breakpoint the shared sidebar primitive renders navigation in an accessible
 * modal sheet. From the large breakpoint upward it renders the standard collapsible desktop
 * sidebar while the header remains sticky.
 */
export function MerchantAppShell({ children }: MerchantAppShellProps) {
  const { state } = useMerchantAuth();
  // Below the desktop breakpoint the mobile-first shell owns the experience:
  // bottom navigation, contextual actions and keyboard-aware layout. The
  // desktop sidebar composition below is unchanged for large viewports.
  const belowDesktop = useIsMobile(1024);
  const permissions = permissionsForShell(state);
  const isNavigationLoading = state.status === 'loading';
  const navigationEmptyMessage = emptyNavigationMessageFor(state);
  const settingsQuery = useQuery({
    ...merchantSettingsQueryOptions(),
    enabled: permissions?.includes('view:settings') ?? false,
  });

  // Desktop scroll lifecycle for the window scroller, mirroring the mobile
  // shell: a destination never visited starts at the top, a revisited one
  // (detail back to list) resumes its remembered position. Keyed by
  // path+search because list filters and pages are URL state.
  const location = useLocation();
  const locationKey = `${location.pathname}${location.search}`;
  const scrollMemory = useRef(new Map<string, number>());
  useEffect(() => {
    if (belowDesktop) return undefined;
    const scroller = document.scrollingElement;
    if (!(scroller instanceof HTMLElement)) return undefined;
    const cancelRestore = restoreElementScroll(
      scroller,
      scrollMemory.current.get(locationKey) ?? 0,
    );
    return () => {
      cancelRestore();
      scrollMemory.current.set(locationKey, window.scrollY);
    };
  }, [locationKey, belowDesktop]);

  if (belowDesktop) {
    return <MerchantMobileShell>{children}</MerchantMobileShell>;
  }

  return (
    <SidebarProvider mobileBreakpoint={1024} className="bg-background text-foreground">
      <a
        href="#merchant-main-content"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:ring-1 focus:ring-ring focus:outline-none"
      >
        Skip to main content
      </a>
      <Sidebar
        collapsible="offcanvas"
        variant="inset"
        mobileTitle="Merchant administration navigation"
        mobileDescription="Navigate store operational areas."
      >
        <SidebarHeader className="min-h-16 justify-center border-b border-sidebar-border px-4 py-4 pr-14 lg:h-14 lg:py-0 lg:pr-4">
          <MerchantSidebarBrand
            storeName={settingsQuery.data?.name}
            logoUrl={settingsQuery.data?.logoUrl}
          />
          <div className="space-y-2 pt-2 lg:hidden">
            <p className="text-xs text-muted-foreground">Navigate store operational areas.</p>
            <TenantScopeBadge />
          </div>
        </SidebarHeader>
        <SidebarContent className="px-2 py-4">
          <MerchantSidebarNav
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
        <MerchantShellHeader />
        <main
          id="merchant-main-content"
          tabIndex={-1}
          className="flex min-w-0 flex-1 flex-col outline-none"
        >
          {children}
        </main>
      </div>
    </SidebarProvider>
  );
}
