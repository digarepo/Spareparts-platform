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
import { restoreElementScroll } from '../../lib/scroll/restore-scroll';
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

  // Scroll lifecycle keyed by path+search: a destination never visited in
  // this shell session starts at the top, while a revisited one (detail back
  // to list, tab round trips) resumes its remembered position. Without the
  // explicit zero the persistent scroll container leaks the previous route's
  // offset into the next screen.
  const scrollMemory = useRef(new Map<string, number>());
  const locationKey = `${location.pathname}${location.search}`;
  useEffect(() => {
    const node = document.getElementById('mobile-shell-main');
    if (!node) return undefined;
    const cancelRestore = restoreElementScroll(node, scrollMemory.current.get(locationKey) ?? 0);
    // Positions are captured continuously, not at cleanup time: when a
    // shorter page replaces a longer one the container clamps scrollTop
    // during the DOM commit, so reading it in the cleanup would already see
    // the destroyed clamped value rather than the position the user left.
    const record = () => {
      scrollMemory.current.set(locationKey, node.scrollTop);
    };
    node.addEventListener('scroll', record, { passive: true });
    return () => {
      cancelRestore();
      node.removeEventListener('scroll', record);
    };
  }, [locationKey]);

  const scrollMainToTop = useCallback((behavior: ScrollBehavior = 'auto') => {
    document.getElementById('mobile-shell-main')?.scrollTo({ top: 0, behavior });
  }, []);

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

  // Every screen reserves one slim top row for the bell so it never
  // overlaps headings, values or scrolling content. Detail screens add the
  // single back control on the same row.
  const header = (
    <header className="flex items-center gap-2 px-2 pt-[calc(0.125rem+env(safe-area-inset-top))]">
      {canGoBack ? (
        <button
          type="button"
          aria-label="Back"
          onClick={handleBack}
          className="flex size-10 flex-none items-center justify-center rounded-full text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
        >
          <ChevronLeft aria-hidden="true" className="size-6" />
        </button>
      ) : null}
      <div className="min-w-0 flex-1" />
      {orderVisible ? (
        <NotificationBell unreadCount={unreadCount} onClick={() => navigate('/notifications')} />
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
            indicator={tab.id === 'orders' && showOrdersIndicator}
            onClick={() => {
              // Reselecting the active destination scrolls to the top rather
              // than dead-ending on a no-op navigation.
              if (activeTab === tab.id) {
                scrollMainToTop('smooth');
                return;
              }
              navigate(tab.path);
            }}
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
