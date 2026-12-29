/**
 * Mobile notification access control composed into page anatomy.
 *
 * @remarks
 * - **Scope:** merchant-dashboard below the desktop breakpoint.
 * - **Authority:** the backend unread count; unknown is distinct from zero.
 * - **Invariants:** one honest unread badge; a genuinely new alert rings
 *   once per shell session; below the desktop breakpoint only — desktop
 *   notification access lives in the shell header.
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { Bell } from 'lucide-react';
import { cn } from '@spareparts/ui/lib/utils';

import { useMerchantAuth } from '../../lib/auth';
import { can } from '../../lib/auth/permissions';
import { useMerchantUnreadCountQuery } from '../../lib/notifications';

/**
 * Renders the circular notification bell with honest unread state.
 *
 * @param props - Component props.
 * @param props.className - Optional additional classes, for example tonal
 * overrides when composed onto the dark sales hero.
 * @returns The bell button, or null when alerts are unauthorized.
 *
 * @remarks
 * The button carries `lg:hidden` so shared page compositions can render it
 * unconditionally: below the desktop breakpoint it integrates into the page
 * anatomy; on desktop the shell header owns notification access.
 */
export function MobileNotificationBell({ className }: { className?: string }) {
  const navigate = useNavigate();
  const { state } = useMerchantAuth();
  const permissions = state.status === 'authenticated' ? state.user.permissions : undefined;
  const orderVisible = Boolean(permissions && can(permissions, 'view', 'orders'));
  const unreadQuery = useMerchantUnreadCountQuery(orderVisible);
  const unreadCount = unreadQuery.data?.unreadCount;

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

  if (!orderVisible) return null;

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
      onClick={() => navigate('/notifications')}
      className={cn(
        'relative flex size-10 flex-none items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 lg:hidden',
        className,
      )}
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
