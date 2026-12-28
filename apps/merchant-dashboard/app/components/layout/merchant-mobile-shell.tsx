/**
 * Composes the merchant mobile-first application shell.
 *
 * @remarks
 * - **Scope:** merchant-dashboard below the desktop breakpoint.
 * - **Authority:** navigation visibility derives from backend-resolved
 *   permissions through the same helpers as the desktop sidebar; the shell
 *   never fabricates access.
 * - **Invariants:** the floating bottom navigation appears only on the five
 *   root destinations; task screens compose their own contextual action bar
 *   through the footer portal; the software keyboard resizes rather than
 *   overlaps the shell; browser history remains the navigation truth;
 *   merchant identity lives in More, not on ordinary browsing screens;
 *   exactly one accessible back control exists on detail screens.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { Bell, ChevronLeft, ClipboardList, Home, Menu, Package, Plus } from 'lucide-react';

import {
  BottomNavigation,
  BottomNavigationItem,
} from '@spareparts/ui/components/ui/bottom-navigation';
import { MobileShell } from '@spareparts/ui/components/ui/mobile-shell';

import { useMerchantAuth } from '../../lib/auth';
import { can } from '../../lib/auth/permissions';
import { useMerchantUnreadCountQuery } from '../../lib/notifications';
import { useMerchantDashboardQuery } from '../../lib/dashboard';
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

/**
 * Renders the notification bell with honest unread state.
 *
 * @param props - Component props.
 * @param props.unreadCount - Confirmed unread count, or undefined when unknown.
 * @param props.enabled - Whether the alerts surface is authorized.
 * @param props.onClick - Navigation handler.
 * @returns The circular floating bell button.
 *
 * @remarks
 * Unknown is distinct from zero: while the count is unverified no badge and
 * no zero-claim appears. A genuinely new alert (count increases during this
 * shell session) triggers one gentle ring; polling refreshes and navigation
 * never reanimate. The animation is absent under reduced motion.
 */
function NotificationBell({
  unreadCount,
  onClick,
}: {
  unreadCount: number | undefined;
  onClick: () => void;
}) {
  const [ringing, setRinging] = useState(false);
  const previousCount = useRef<number | undefined>(undefined);

  useEffect(() => {
    const previous = previousCount.current;
    if (previous !== undefined && unreadCount !== undefined && unreadCount > previous) {
      setRinging(true);
      const timeout = window.setTimeout(() => setRinging(false), 1100);
      previousCount.current = unreadCount;
      return () => window.clearTimeout(timeout);
    }
    if (unreadCount !== undefined) previousCount.current = unreadCount;
    return undefined;
  }, [unreadCount]);

  const capped = unreadCount !== undefined && unreadCount > 99 ? '99+' : unreadCount;
  const label =
    unreadCount === undefined
      ? 'Notifications'
      : unreadCount > 0
        ? `Notifications, ${unreadCount} unread ${unreadCount === 1 ? 'alert' : 'alerts'}`
        : 'Notifications, no unread alerts';

  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="relative flex size-10 flex-none items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
    >
      <Bell
        aria-hidden="true"
        className={ringing ? 'size-5 animate-bell-ring' : 'size-5'}
        style={ringing ? { transformOrigin: '50% 0.15rem' } : undefined}
      />
      {unreadCount !== undefined && unreadCount > 0 ? (
        <span
          aria-hidden="true"
          className="absolute -top-1 -right-1 flex min-h-[18px] min-w-[18px] items-center justify-center rounded-full bg-notification px-1 text-[0.625rem] font-semibold leading-none text-notification-foreground tabular-nums"
        >
          {capped}
        </span>
      ) : null}
    </button>
  );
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
  const orderVisible = Boolean(permissions && can(permissions, 'view', 'orders'));
  const unreadQuery = useMerchantUnreadCountQuery(orderVisible);
  const unreadCount = unreadQuery.data?.unreadCount;
  // The Orders indicator means verified actionable work: orders awaiting
  // confirmation. It is deliberately independent of the notification bell
  // count so the two signals can be tested and trusted separately. Hidden
  // whenever the count is unverified or zero.
  const dashboardQuery = useMerchantDashboardQuery({ enabled: orderVisible });
  const actionableOrders = dashboardQuery.data?.orders.toConfirmCount;
  const showOrdersIndicator = actionableOrders !== undefined && actionableOrders > 0;

  const activeTab = rootTabForPathname(location.pathname);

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

  // Detail screens keep a compact back row. Root tabs carry no header strip
  // at all: content starts at the safe inset and the bell floats at the
  // upper right as a non-blocking overlay instead.
  const header = canGoBack ? (
    <header className="flex items-center gap-2 px-2 pt-[calc(0.125rem+env(safe-area-inset-top))]">
      <button
        type="button"
        aria-label="Back"
        onClick={handleBack}
        className="flex size-10 flex-none items-center justify-center rounded-full text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
      >
        <ChevronLeft aria-hidden="true" className="size-6" />
      </button>
      <div className="min-w-0 flex-1" />
      {orderVisible ? (
        <NotificationBell unreadCount={unreadCount} onClick={() => navigate('/notifications')} />
      ) : null}
    </header>
  ) : null;

  const overlay =
    !canGoBack && orderVisible ? (
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-end pt-[calc(0.375rem+env(safe-area-inset-top))] pr-3">
        <div className="pointer-events-auto">
          <NotificationBell unreadCount={unreadCount} onClick={() => navigate('/notifications')} />
        </div>
      </div>
    ) : null;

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
            indicator={tab.id === 'orders' && showOrdersIndicator}
            onClick={() => navigate(tab.path)}
          />
        ))}
      </BottomNavigation>
    ) : null;

  return (
    <MerchantMobileFooterHostContext.Provider value={footerHost}>
      <MobileShell header={header} footer={<div ref={setFooterHost}>{footer}</div>} overlay={overlay}>
        <div ref={mainRef}>{children}</div>
      </MobileShell>
    </MerchantMobileFooterHostContext.Provider>
  );
}
