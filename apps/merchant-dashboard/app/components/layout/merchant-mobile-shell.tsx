/**
 * Composes the merchant mobile-first application shell.
 *
 * @remarks
 * - **Scope:** merchant-dashboard below the desktop breakpoint.
 * - **Authority:** navigation visibility derives from backend-resolved
 *   permissions through the same helpers as the desktop sidebar; the shell
 *   never fabricates access.
 * - **Invariants:** the bottom navigation appears only on the five root
 *   destinations; task screens compose their own contextual action bar
 *   through the footer portal; the software keyboard resizes rather than
 *   overlaps the shell; browser history remains the navigation truth.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useQuery } from '@tanstack/react-query';
import { Bell, ChevronLeft, ClipboardList, Home, Menu, Package, Plus } from 'lucide-react';

import {
  BottomNavigation,
  BottomNavigationItem,
} from '@spareparts/ui/components/ui/bottom-navigation';
import { MobileShell } from '@spareparts/ui/components/ui/mobile-shell';

import { useMerchantAuth } from '../../lib/auth';
import { can } from '../../lib/auth/permissions';
import { merchantSettingsQueryOptions } from '../../lib/settings';
import { useMerchantUnreadCountQuery } from '../../lib/notifications';
import { MerchantMobileFooterHostContext } from './mobile-shell-footer';

const ICON_PROPS = { 'aria-hidden': true as const, className: 'size-5' };

interface RootTab {
  id: 'home' | 'orders' | 'sell' | 'inventory' | 'more';
  label: string;
  path: string;
  icon: ReactNode;
  emphasized?: boolean;
}

function rootTabForPathname(pathname: string): RootTab['id'] | null {
  if (pathname === '/dashboard' || pathname === '/') return 'home';
  if (pathname === '/orders') return 'orders';
  if (pathname === '/sell') return 'sell';
  if (pathname === '/inventory') return 'inventory';
  if (pathname === '/more') return 'more';
  return null;
}

function brandInitials(storeName?: string): string {
  if (!storeName) return 'S';
  const words = storeName.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'S';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]!.charAt(0) + words[1]!.charAt(0)).toUpperCase();
}

/**
 * Renders the merchant mobile shell for small viewports.
 *
 * @param props - Component props.
 * @param props.children - Guarded route content.
 * @returns The mobile shell composition.
 */
export function MerchantMobileShell({ children }: { children: ReactNode }) {
  const { state } = useMerchantAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const permissions = state.status === 'authenticated' ? state.user.permissions : undefined;
  const settingsQuery = useQuery({
    ...merchantSettingsQueryOptions(),
    enabled: Boolean(permissions?.includes('view:settings')),
  });
  const orderVisible = Boolean(permissions && can(permissions, 'view', 'orders'));
  const unreadQuery = useMerchantUnreadCountQuery(orderVisible);
  const unreadCount = unreadQuery.data?.unreadCount ?? 0;

  const activeTab = rootTabForPathname(location.pathname);
  const storeName = settingsQuery.data?.name;
  const logoUrl = settingsQuery.data?.logoUrl;

  const [footerHost, setFooterHost] = useState<HTMLElement | null>(null);
  const mainRef = useRef<HTMLDivElement | null>(null);

  // Scroll position memory keyed by path+search so list position survives
  // detail navigation. Entries are written on unmount and restored on mount.
  const scrollMemory = useRef(new Map<string, number>());
  const locationKey = `${location.pathname}${location.search}`;
  useEffect(() => {
    const node = document.getElementById('mobile-shell-main');
    if (!node) return undefined;
    const saved = scrollMemory.current.get(locationKey);
    if (saved !== undefined) {
      node.scrollTop = saved;
    }
    return () => {
      scrollMemory.current.set(locationKey, node.scrollTop);
    };
  }, [locationKey]);

  const canGoBack = activeTab === null;
  const handleBack = useCallback(() => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/dashboard');
    }
  }, [navigate]);

  const tabs = useMemo<RootTab[]>(() => {
    const list: RootTab[] = [];
    list.push({ id: 'home', label: 'Home', path: '/dashboard', icon: <Home {...ICON_PROPS} /> });
    if (permissions && can(permissions, 'view', 'orders')) {
      list.push({
        id: 'orders',
        label: 'Orders',
        path: '/orders',
        icon: <ClipboardList {...ICON_PROPS} />,
      });
    }
    if (permissions && can(permissions, 'act', 'inventory')) {
      list.push({
        id: 'sell',
        label: 'Sell',
        path: '/sell',
        icon: <Plus {...ICON_PROPS} />,
        emphasized: true,
      });
    }
    if (permissions && can(permissions, 'view', 'inventory')) {
      list.push({
        id: 'inventory',
        label: 'Inventory',
        path: '/inventory',
        icon: <Package {...ICON_PROPS} />,
      });
    }
    list.push({ id: 'more', label: 'More', path: '/more', icon: <Menu {...ICON_PROPS} /> });
    return list;
  }, [permissions]);

  const header = (
    <header className="flex items-center gap-2 border-b border-border bg-card px-2 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
      {canGoBack ? (
        <button
          type="button"
          aria-label="Back"
          onClick={handleBack}
          className="flex size-11 items-center justify-center rounded-lg text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
        >
          <ChevronLeft aria-hidden="true" className="size-6" />
        </button>
      ) : (
        <span className="flex size-11 items-center justify-center" aria-hidden="true">
          {logoUrl ? (
            <img
              src={logoUrl}
              alt=""
              className="size-8 rounded-md border border-border bg-background object-contain"
            />
          ) : (
            <span className="flex size-8 items-center justify-center rounded-md border border-border bg-primary text-[0.6875rem] font-semibold text-primary-foreground">
              {brandInitials(storeName)}
            </span>
          )}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">
          {canGoBack ? '' : (storeName ?? 'Store')}
        </span>
        {!canGoBack ? (
          <span className="block truncate text-xs text-muted-foreground">LeMekina merchant</span>
        ) : null}
      </div>
      {orderVisible ? (
        <button
          type="button"
          aria-label={
            unreadCount > 0
              ? `Notifications, ${unreadCount} unread ${unreadCount === 1 ? 'alert' : 'alerts'}`
              : 'Notifications, no unread alerts'
          }
          onClick={() => navigate('/notifications')}
          className="relative flex size-11 items-center justify-center rounded-lg text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
        >
          <Bell aria-hidden="true" className="size-5" />
          {unreadCount > 0 ? (
            <span
              aria-hidden="true"
              className="absolute right-2 top-2 size-1.5 rounded-full bg-destructive"
            />
          ) : null}
        </button>
      ) : null}
    </header>
  );

  const footer =
    activeTab !== null ? (
      <BottomNavigation>
        {tabs.map((tab) => (
          <BottomNavigationItem
            key={tab.id}
            label={tab.label}
            icon={tab.icon}
            active={activeTab === tab.id}
            emphasized={tab.emphasized}
            indicator={tab.id === 'orders' && unreadCount > 0}
            onClick={() => navigate(tab.path)}
          />
        ))}
      </BottomNavigation>
    ) : null;

  return (
    <MerchantMobileFooterHostContext.Provider value={footerHost}>
      <MobileShell header={header} footer={<div ref={setFooterHost}>{footer}</div>}>
        <div ref={mainRef}>{children}</div>
      </MobileShell>
    </MerchantMobileFooterHostContext.Provider>
  );
}
