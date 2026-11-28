/**
 * Composes the responsive platform-admin application shell.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** navigation visibility comes from backend-resolved permissions and the authoritative route inventory.
 * - **Invariants:** the scope indicator is always visible, navigation fails closed, and shell composition never fabricates access.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { ShieldCheck } from 'lucide-react';

import { usePlatformAuth, type AdminAuthState } from '../../lib/auth';
import { AdminShellHeader } from './admin-shell-header';
import { AdminSidebarNav } from './admin-sidebar-nav';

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

/**
 * Renders the shared desktop sidebar, sticky header, and semantic content outlet for admin routes.
 *
 * @param props - Component props.
 * @param props.children - Route content rendered inside the shell's main area.
 * @returns The responsive platform-admin application shell.
 *
 * @remarks
 * Small viewports use a modal navigation drawer. From the large breakpoint upward,
 * navigation becomes a persistent sidebar while the header remains sticky.
 */
export function AdminAppShell({ children }: AdminAppShellProps) {
  const { state } = usePlatformAuth();
  const permissions = permissionsForShell(state);
  const isNavigationLoading = state.status === 'loading';
  const navigationEmptyMessage = emptyNavigationMessageFor(state);

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <a
        href="#admin-main-content"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:ring-2 focus:ring-ring focus:outline-none"
      >
        Skip to main content
      </a>
      <div className="flex min-h-dvh">
        <aside className="hidden shrink-0 border-r border-border bg-sidebar text-sidebar-foreground lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-72 lg:flex-col xl:w-80">
          <div className="flex h-16 shrink-0 items-center border-b border-border px-5">
            <Link
              to="/"
              className="flex min-h-11 min-w-0 items-center gap-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground">
                <ShieldCheck aria-hidden="true" className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">
                  Platform administration
                </span>
                <span className="block truncate text-xs text-muted-foreground">Control plane</span>
              </span>
            </Link>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
            <AdminSidebarNav
              permissions={permissions}
              isLoading={isNavigationLoading}
              emptyMessage={navigationEmptyMessage}
            />
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <AdminShellHeader
            permissions={permissions}
            isNavigationLoading={isNavigationLoading}
            navigationEmptyMessage={navigationEmptyMessage}
          />
          <main id="admin-main-content" tabIndex={-1} className="min-w-0 flex-1 outline-none">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
