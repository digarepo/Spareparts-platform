/**
 * Renders permission-filtered merchant-dashboard navigation from the authoritative route inventory.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** `MERCHANT_ROUTES` is the route and grouping source of truth.
 * - **Invariants:** navigation fails closed, empty sections are omitted, detail routes are excluded, and unknown permissions never reveal links.
 */

import {
  Activity,
  Boxes,
  Building2,
  Circle,
  ClipboardList,
  CreditCard,
  FileText,
  KeyRound,
  LayoutDashboard,
  Package,
  Search,
  ShoppingCart,
  Truck,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useId } from 'react';
import { NavLink, useLocation } from 'react-router';

import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  useSidebar,
} from '@spareparts/ui/components/ui/sidebar';
import { cn } from '@spareparts/ui/lib/utils';

import { getMerchantNavigationSections } from '../../lib/navigation';

const navigationIcons: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  products: Package,
  orders: ShoppingCart,
  fulfillment: Truck,
  inventory: Boxes,
  tenants: Building2,
  policies: FileText,
  'search-governance': Search,
  payments: CreditCard,
  audit: ClipboardList,
  'system-health': Activity,
  staff: Users,
  roles: KeyRound,
  settings: Settings,
};

/**
 * Properties for the permission-aware merchant-dashboard sidebar navigation.
 */
export interface MerchantSidebarNavProps {
  /** Exact backend-provided permission identifiers for the current user. */
  permissions?: readonly string[] | ReadonlySet<string>;
  /** Whether access is still being resolved and navigation should show placeholders. */
  isLoading?: boolean;
  /** Safe explanatory message displayed when no navigation sections are accessible. */
  emptyMessage?: string;
  /** Called after a navigation link is selected. */
  onNavigate?: () => void;
  /** Optional additional classes for the navigation container. */
  className?: string;
}

function isNavigationItemActive(pathname: string, itemPath: string): boolean {
  return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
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
 * This component composes the shared shadcn sidebar primitives and must render inside a
 * `SidebarProvider`. Mobile sheet navigation closes after a successful link selection.
 */
export function MerchantSidebarNav({
  permissions,
  isLoading = false,
  emptyMessage = 'No accessible administration areas.',
  onNavigate,
  className,
}: MerchantSidebarNavProps) {
  const baseId = useId();
  const location = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  const sections = getMerchantNavigationSections(permissions);

  const handleNavigate = () => {
    if (isMobile) setOpenMobile(false);
    onNavigate?.();
  };

  if (isLoading) {
    return (
      <div aria-busy="true" aria-label="Loading navigation" className={cn('space-y-5', className)}>
        {[0, 1].map((section) => (
          <SidebarGroup key={section} className="space-y-2 p-0">
            <SidebarMenuSkeleton className="h-3 w-24 px-0" />
            <SidebarMenuSkeleton showIcon className="h-11 lg:h-7" />
            <SidebarMenuSkeleton showIcon className="h-11 lg:h-7" />
          </SidebarGroup>
        ))}
      </div>
    );
  }

  if (sections.length === 0) {
    return (
      <nav aria-label="Merchant workspace" className={className}>
        <div className="rounded-lg border border-dashed border-border px-3 py-3 text-xs leading-5 text-muted-foreground">
          {emptyMessage}
        </div>
      </nav>
    );
  }

  return (
    <nav aria-label="Merchant workspace" className={cn('space-y-6', className)}>
      {sections.map((section) => {
        const headingId = `${baseId}-${section.id}`;
        return (
          <section key={section.id} aria-labelledby={headingId}>
            <SidebarGroup className="p-0">
              <SidebarGroupLabel
                id={headingId}
                className="px-3 text-[0.625rem] font-semibold tracking-wide uppercase"
              >
                {section.label}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {section.items.map((item) => {
                    const Icon = navigationIcons[item.id] ?? Circle;
                    return (
                      <SidebarMenuItem key={item.id}>
                        <SidebarMenuButton
                          asChild
                          isActive={isNavigationItemActive(location.pathname, item.path)}
                          tooltip={item.title}
                          className="min-h-11 px-3 lg:min-h-7 text-xs"
                        >
                          <NavLink to={item.path} onClick={handleNavigate}>
                            <Icon aria-hidden="true" />
                            <span>{item.title}</span>
                          </NavLink>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </section>
        );
      })}
    </nav>
  );
}
