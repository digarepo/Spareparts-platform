/**
 * Renders the responsive platform-admin shell header.
 *
 * @remarks
 * The platform-scope indicator is always visible and cannot be dismissed. Navigation opening,
 * closing, and desktop collapse behavior are controlled by the shared shadcn sidebar provider.
 */

import { Link } from 'react-router';

import { SidebarTrigger } from '@spareparts/ui/components/ui/sidebar';

import { PlatformScopeBadge } from './platform-scope-badge';

/**
 * Renders the sticky shell header with sidebar control and permanent scope disclosure.
 *
 * @returns The responsive admin shell header.
 */
export function AdminShellHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur supports-backdrop-filter:bg-background/75">
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
        <SidebarTrigger aria-label="Toggle navigation" className="size-11" />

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
