/**
 * Defines the merchant More destination.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/more` — mobile root destination exposing
 *   every authorized secondary module.
 * - **Authority:** the authoritative route inventory filters items by the
 *   backend-resolved permission set; nothing renders without access.
 * - **Invariants:** no fictional or empty functionality appears; every row
 *   navigates to an existing authorized surface.
 */

import { useNavigate } from 'react-router';

import {
  Bell,
  ChevronRight,
  ClipboardList,
  FileText,
  Package,
  ScrollText,
  Settings,
  Truck,
  User,
  Users,
  Wallet,
} from 'lucide-react';

import type { MerchantResource } from '../lib/auth/permissions';
import { can } from '../lib/auth/permissions';
import { useMerchantAuth } from '../lib/auth';

interface MoreItem {
  id: string;
  label: string;
  description: string;
  path: string;
  icon: React.ReactNode;
  resource: MerchantResource;
}

const ICON = { 'aria-hidden': true as const, className: 'size-5' };

const MORE_ITEMS: readonly MoreItem[] = [
  {
    id: 'products',
    label: 'Products',
    description: 'Catalog, pricing and listings',
    path: '/products',
    icon: <Package {...ICON} />,
    resource: 'catalog',
  },
  {
    id: 'fulfillment',
    label: 'Fulfillment',
    description: 'Picking, packing and handover',
    path: '/fulfillment',
    icon: <Truck {...ICON} />,
    resource: 'fulfillment',
  },
  {
    id: 'payments',
    label: 'Payments',
    description: 'Payment outcomes and references',
    path: '/payments',
    icon: <Wallet {...ICON} />,
    resource: 'payments',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    description: 'Order alerts and preferences',
    path: '/notifications',
    icon: <Bell {...ICON} />,
    resource: 'orders',
  },
  {
    id: 'staff',
    label: 'Staff',
    description: 'People and permissions',
    path: '/staff',
    icon: <Users {...ICON} />,
    resource: 'staff',
  },
  {
    id: 'audit',
    label: 'Activity log',
    description: 'Recorded actions in your store',
    path: '/audit',
    icon: <ScrollText {...ICON} />,
    resource: 'audit',
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Store profile, documents and preferences',
    path: '/settings',
    icon: <Settings {...ICON} />,
    resource: 'settings',
  },
  {
    id: 'profile',
    label: 'Your account',
    description: 'Sign-in and security',
    path: '/profile',
    icon: <User {...ICON} />,
    resource: 'settings',
  },
] as const;

/**
 * Renders the More menu as large touch rows grouped by capability.
 *
 * @returns The authorized secondary module menu.
 */
export default function MoreRoute() {
  const { state } = useMerchantAuth();
  const navigate = useNavigate();
  const permissions = state.status === 'authenticated' ? state.user.permissions : undefined;
  const items = MORE_ITEMS.filter(
    (item) => permissions && can(permissions, 'view', item.resource),
  );

  return (
    <div className="px-4 py-5">
      <h1 className="text-xl font-semibold tracking-tight">More</h1>
      <div className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => navigate(item.path)}
            className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:bg-accent active:bg-accent"
          >
            <span
              aria-hidden="true"
              className="flex size-9 flex-none items-center justify-center rounded-lg bg-secondary text-secondary-foreground"
            >
              {item.icon}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{item.label}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {item.description}
              </span>
            </span>
            <ChevronRight aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
          </button>
        ))}
        {items.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">
            No additional areas are available for this account.
          </p>
        ) : null}
      </div>
      <p className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
        <FileText aria-hidden="true" className="size-3.5" />
        Areas appear here based on the permissions your store owner granted.
      </p>
    </div>
  );
}
