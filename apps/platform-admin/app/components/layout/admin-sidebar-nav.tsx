/**
 * Renders permission-filtered platform-admin navigation from the authoritative route inventory.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** `ADMIN_ROUTES` is the route and grouping source of truth.
 * - **Invariants:** navigation fails closed, empty sections are omitted, detail routes are excluded, and unknown permissions never reveal links.
 */

import {
  Activity,
  Building2,
  Circle,
  ClipboardList,
  CreditCard,
  FileText,
  KeyRound,
  LayoutDashboard,
  Search,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { NavLink } from 'react-router';
import { useId } from 'react';

import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import { cn } from '@spareparts/ui/lib/utils';

import { getAdminNavigationSections } from '../../lib/navigation';

const navigationIcons: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  tenants: Building2,
  policies: FileText,
  'search-governance': Search,
  payments: CreditCard,
  audit: ClipboardList,
  'system-health': Activity,
  staff: Users,
  roles: KeyRound,
};

/**
 * Properties for the permission-aware platform-admin sidebar navigation.
 */
export interface AdminSidebarNavProps {
  /** Exact backend-provided permission identifiers for the current user. */
  permissions?: readonly string[] | ReadonlySet<string>;
  /** Whether access is still being resolved and navigation should show placeholders. */
  isLoading?: boolean;
  /** Safe explanatory message displayed when no navigation sections are accessible. */
  emptyMessage?: string;
  /** Called after a navigation link is selected, primarily to close mobile navigation. */
  onNavigate?: () => void;
  /** Optional additional classes for the navigation container. */
  className?: string;
}

/**
 * Renders grouped navigation links whose visibility is filtered by exact permissions.
 *
 * @param props - Component props.
 * @param props.permissions - Exact backend-provided permission identifiers for the current user.
 * @param props.isLoading - Whether access is still being resolved.
 * @param props.emptyMessage - Safe message displayed when no sections are accessible.
 * @param props.onNavigate - Callback invoked after a navigation link is selected.
 * @param props.className - Optional additional classes for the navigation container.
 * @returns Permission-filtered navigation grouped by the authoritative information architecture.
 *
 * @remarks
 * This component accepts an already resolved permission set but still evaluates visibility
 * itself, keeping link filtering colocated with rendering and fail-closed by default.
 */
export function AdminSidebarNav({
  permissions,
  isLoading = false,
  emptyMessage = 'No accessible administration areas.',
  onNavigate,
  className,
}: AdminSidebarNavProps) {
  const baseId = useId();
  const sections = getAdminNavigationSections(permissions);

  if (isLoading) {
    return (
      <div aria-busy="true" aria-label="Loading navigation" className={cn('space-y-5', className)}>
        {[0, 1].map((section) => (
          <div key={section} className="space-y-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ))}
      </div>
    );
  }

  if (sections.length === 0) {
    return (
      <nav aria-label="Platform administration" className={className}>
        <div className="rounded-lg border border-dashed border-border px-3 py-4 text-sm leading-6 text-muted-foreground">
          {emptyMessage}
        </div>
      </nav>
    );
  }

  return (
    <nav aria-label="Platform administration" className={cn('space-y-6', className)}>
      {sections.map((section) => {
        const headingId = `${baseId}-${section.id}`;
        return (
          <section key={section.id} aria-labelledby={headingId} className="space-y-2">
            <div
              id={headingId}
              className="px-3 text-xs leading-5 font-semibold tracking-wide text-muted-foreground uppercase"
            >
              {section.label}
            </div>
            <ul className="space-y-1">
              {section.items.map((item) => {
                const Icon = navigationIcons[item.id] ?? Circle;
                return (
                  <li key={item.id}>
                    <NavLink
                      to={item.path}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        cn(
                          'group flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                          isActive
                            ? 'bg-accent text-accent-foreground shadow-xs'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                        )
                      }
                    >
                      <Icon aria-hidden="true" className="size-4 shrink-0" />
                      <span className="min-w-0 truncate">{item.title}</span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}
