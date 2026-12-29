/**
 * Shell notification bell with the persistent unread badge.
 *
 * @remarks The bell navigates to the notification center; it never performs
 * any order action. The badge count comes from the recipient-scoped unread
 * endpoint and refreshes in the background without depending on any
 * dashboard tab staying open (delivery itself is server-side).
 */

import { Link } from 'react-router';

import { useMerchantUnreadCountQuery } from '../../lib/notifications';
import { useMerchantAuth } from '../../lib/auth';
import { can } from '../../lib/auth/permissions';

function BellIcon() {
  return (
    <svg
      aria-hidden="true"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      viewBox="0 0 24 24"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

export function MerchantNotificationBell() {
  const { state } = useMerchantAuth();
  const authenticated = state.status === 'authenticated';
  // Notification recipients are order actors by design; staff without order
  // visibility never receive alerts, so the bell stays hidden for them.
  const orderVisible = authenticated && can(state.user.permissions, 'view', 'orders');
  const query = useMerchantUnreadCountQuery(authenticated && orderVisible);
  const count = query.data?.unreadCount ?? 0;
  const label =
    count === 0
      ? 'Notifications, no unread alerts'
      : count > 99
        ? 'Notifications, more than 99 unread alerts'
        : `Notifications, ${count} unread ${count === 1 ? 'alert' : 'alerts'}`;

  if (!orderVisible) return null;

  return (
    <Link
      to="/notifications"
      aria-label={label}
      className="relative flex size-11 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:size-8"
    >
      <BellIcon />
      {count > 0 ? (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 end-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-notification px-1 text-[0.625rem] font-semibold leading-none text-notification-foreground tabular-nums"
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  );
}
