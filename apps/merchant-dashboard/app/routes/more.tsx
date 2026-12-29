/**
 * Defines the merchant More destination.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/more` — mobile root destination exposing
 *   merchant identity, appearance and every authorized secondary module.
 * - **Authority:** the authoritative route inventory filters items by the
 *   backend-resolved permission set; nothing renders without access;
 *   identity data comes from the validated settings and profile contracts.
 * - **Invariants:** no fictional or empty functionality appears; every row
 *   navigates to an existing authorized surface.
 */

import { PlatformMark } from '@spareparts/ui/components/ui/platform-mark';
import { useNavigate } from 'react-router';

import {
  Bell,
  ChevronRight,
  ClipboardList,
  Monitor,
  Moon,
  Package,
  ScrollText,
  Settings,
  Sun,
  Truck,
  User,
  Users,
  Wallet,
} from 'lucide-react';

import { useTheme } from '@spareparts/ui/providers/theme-provider';

import type { MerchantResource } from '../lib/auth/permissions';
import { can } from '../lib/auth/permissions';
import { useMerchantAuth } from '../lib/auth';
import { useQuery } from '@tanstack/react-query';

import { merchantSettingsQueryOptions } from '../lib/settings';
import { MobileNotificationBell } from '../components/layout/mobile-notification-bell';

interface MoreItem {
  id: string;
  label: string;
  path: string;
  icon: React.ReactNode;
  resource: MerchantResource;
}

const ICON = { 'aria-hidden': true as const, className: 'size-5' };

const MORE_ITEMS: readonly MoreItem[] = [
  {
    id: 'products',
    label: 'Products',
    path: '/products',
    icon: <Package {...ICON} />,
    resource: 'catalog',
  },
  {
    id: 'fulfillment',
    label: 'Fulfillment',
    path: '/fulfillment',
    icon: <Truck {...ICON} />,
    resource: 'fulfillment',
  },
  {
    id: 'payments',
    label: 'Payments',
    path: '/payments',
    icon: <Wallet {...ICON} />,
    resource: 'payments',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    path: '/notifications',
    icon: <Bell {...ICON} />,
    resource: 'orders',
  },
  {
    id: 'staff',
    label: 'Staff',
    path: '/staff',
    icon: <Users {...ICON} />,
    resource: 'staff',
  },
  {
    id: 'audit',
    label: 'Activity log',
    path: '/audit',
    icon: <ScrollText {...ICON} />,
    resource: 'audit',
  },
  {
    id: 'settings',
    label: 'Settings',
    path: '/settings',
    icon: <Settings {...ICON} />,
    resource: 'settings',
  },
  {
    id: 'profile',
    label: 'Your account',
    path: '/profile',
    icon: <User {...ICON} />,
    resource: 'settings',
  },
] as const;

function brandInitials(storeName?: string): string {
  if (!storeName) return 'S';
  const words = storeName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'S';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]!.charAt(0) + words[1]!.charAt(0)).toUpperCase();
}

const THEME_OPTIONS = [
  { value: 'system', label: 'System', icon: <Monitor aria-hidden="true" className="size-4" /> },
  { value: 'light', label: 'Light', icon: <Sun aria-hidden="true" className="size-4" /> },
  { value: 'dark', label: 'Dark', icon: <Moon aria-hidden="true" className="size-4" /> },
] as const;

/**
 * Renders the merchant identity card: circular store logo or initials, store
 * name and the signed-in account, navigating to the account surface.
 */
function MerchantIdentityCard({ settingsVisible }: { settingsVisible: boolean }) {
  const navigate = useNavigate();
  const settingsQuery = useQuery({
    ...merchantSettingsQueryOptions(),
    enabled: settingsVisible,
  });
  const storeName = settingsQuery.data?.name;
  const logoUrl = settingsQuery.data?.logoUrl;

  // Identity is never fabricated: while verification is pending the card says
  // so, and a failed load turns the card itself into the recovery action
  // rather than showing a generic placeholder name.
  const identityPending = settingsVisible && settingsQuery.isPending;
  const identityFailed = settingsVisible && settingsQuery.isError && !settingsQuery.data;

  return (
    <button
      type="button"
      onClick={() => {
        if (identityFailed) {
          void settingsQuery.refetch();
        } else {
          navigate('/settings');
        }
      }}
      className="flex w-full items-center gap-3 rounded-xl border border-border bg-card px-4 py-3.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring active:bg-accent"
    >
      <span aria-hidden="true" className="flex-none">
        {logoUrl ? (
          <img
            src={logoUrl}
            alt=""
            className="size-11 rounded-full border border-border bg-background object-cover"
          />
        ) : (
          <span className="flex size-11 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
            {brandInitials(storeName)}
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">
          {identityFailed
            ? 'Store identity unavailable'
            : identityPending
              ? 'Verifying store…'
              : (storeName ?? 'Store')}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {identityFailed
            ? 'Tap to try again'
            : 'Store profile, verification and settings'}
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
    </button>
  );
}

/**
 * Renders the appearance preference: System, Light or Dark, persisted through
 * the application theme provider.
 */
function AppearanceRow() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">Appearance</span>
        <div
          role="group"
          aria-label="Appearance"
          className="flex rounded-full border border-border bg-background p-0.5"
        >
          {THEME_OPTIONS.map((option) => {
            const selected = theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={selected}
                onClick={() => setTheme(option.value)}
                className={`flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                  selected
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground active:bg-accent'
                }`}
              >
                {option.icon}
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Renders the More menu: identity, appearance, then authorized destinations.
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
    <div className="flex flex-col gap-4 px-4 py-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold tracking-tight">More</h1>
        <MobileNotificationBell />
      </div>
      <MerchantIdentityCard settingsVisible={Boolean(permissions?.includes('view:settings'))} />
      <AppearanceRow />
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => navigate(item.path)}
            className="flex min-h-13 w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:bg-accent active:bg-accent"
          >
            <span
              aria-hidden="true"
              className="flex size-9 flex-none items-center justify-center rounded-lg bg-secondary text-secondary-foreground"
            >
              {item.icon}
            </span>
            <span className="min-w-0 flex-1 text-sm font-medium">{item.label}</span>
            <ChevronRight aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
          </button>
        ))}
        {items.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">
            No additional areas are available for this account.
          </p>
        ) : null}
      </div>

      <p className="flex items-center justify-center gap-2 pb-1 pt-4 text-xs text-muted-foreground">
        <PlatformMark size={14} />
        <span>LeMekina</span>
      </p>
    </div>
  );
}
