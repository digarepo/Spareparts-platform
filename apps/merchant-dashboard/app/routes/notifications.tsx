/** Merchant notification center: persistent order alert history for the signed-in staff member. */

import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { Route } from './+types/notifications';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Button } from '@spareparts/ui/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@spareparts/ui/components/ui/card';

import { MerchantPage, MerchantPageHeader, MerchantSection } from '../components/page';
import { MerchantButton } from '../components/page/merchant-button';
import {
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useMerchantNotificationsQuery,
  usePushVapidKeyQuery,
} from '../lib/notifications';
import { currentBrowserPushEndpoint, detectPushSupport } from '../lib/push';
import { getMerchantRouteMeta } from '../lib/navigation';
import { formatDateTime } from '../lib/format';
import type { MerchantNotificationItem } from '@spareparts/contracts/tenant';

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('notifications');
}

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  preparing: 'Preparing',
  ready: 'Ready for pickup',
  completed: 'Completed',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

function orderStatusBadgeVariant(
  status: string | null,
): 'warning' | 'success' | 'destructive' | 'neutral' {
  if (status === 'pending') return 'warning';
  if (
    status === 'confirmed' ||
    status === 'preparing' ||
    status === 'ready' ||
    status === 'completed'
  )
    return 'success';
  if (status === 'cancelled' || status === 'expired') return 'destructive';
  return 'neutral';
}

function nextActionFor(status: string | null): string {
  if (status === 'pending') return 'Next action: confirm or cancel this order.';
  if (status === 'confirmed') return 'Next action: prepare the order for handover.';
  if (status === 'preparing') return 'Next action: mark the order ready when preparation finishes.';
  if (status === 'ready') return 'Next action: complete handover when the buyer arrives.';
  if (status === null) return 'This order is no longer visible. It may have been removed.';
  return 'This order no longer needs action. No further steps are required.';
}

/**
 * Legacy alert bodies stored imperative instructions that duplicated the
 * action line with conflicting verbs. Stored history is never rewritten, so
 * the presentation trims exactly those known legacy sentences when they
 * appear at the end of a body; all other recorded content renders intact.
 */
const LEGACY_IMPERATIVES = [
  'Confirm the order to start preparing it.',
  'Confirm it soon so the customer is not kept waiting.',
  'Confirm or cancel the order now.',
];

function presentableBody(body: string): string {
  let text = body;
  for (const sentence of LEGACY_IMPERATIVES) {
    if (text.endsWith(sentence)) {
      text = text.slice(0, -sentence.length).trimEnd();
      if (text.endsWith('·')) text = text.slice(0, -1).trimEnd();
    }
  }
  return text;
}

function stageLabel(stage: MerchantNotificationItem['reminderStage']): string {
  if (stage === 'reminder') return 'Reminder';
  if (stage === 'escalation') return 'Escalation';
  return 'New';
}

function NotificationRow({ item }: { item: MerchantNotificationItem }) {
  const markRead = useMarkNotificationReadMutation();
  const unread = item.readAt === null;

  function recordRead() {
    if (unread && !markRead.isPending) {
      // Read state is recorded best effort; navigation never waits on it and
      // reading never performs any order action. The anchor carries the
      // navigation itself, so opening works before hydration, with keyboard
      // activation, and through native open-in-new-tab affordances.
      markRead.mutate(item.id);
    }
  }

  return (
    <li>
      <Link
        to={item.deepLink}
        onClick={recordRead}
        className={`block w-full rounded-lg border bg-card px-4 py-3 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background hover:bg-muted/60 ${
          item.reminderStage === 'escalation'
            ? 'border-destructive/40 bg-destructive/5'
            : item.reminderStage === 'reminder'
              ? 'border-amber-300/60 dark:border-amber-700/60'
              : 'border-border'
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge
            variant={
              item.reminderStage === 'escalation'
                ? 'destructive'
                : item.reminderStage === 'reminder'
                  ? 'warning'
                  : 'neutral'
            }
          >
            {stageLabel(item.reminderStage)}
          </Badge>
          <Badge variant={orderStatusBadgeVariant(item.orderStatus)}>
            {item.orderStatus
              ? (ORDER_STATUS_LABELS[item.orderStatus] ?? item.orderStatus)
              : 'Unavailable'}
          </Badge>
          {unread ? (
            <span className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-primary">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
              Unread
            </span>
          ) : null}
        </div>
        <div className="mt-2 text-sm font-medium text-foreground">{item.title}</div>
        <div className="mt-1 text-xs leading-5 text-muted-foreground">{presentableBody(item.body)}</div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{nextActionFor(item.orderStatus)}</span>
          <time dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time>
        </div>
      </Link>
    </li>
  );
}

/**
 * Recipient-scoped enrollment guidance.
 *
 * @remarks Shown only when this browser can receive push, the deployment is
 * configured, and this device is not yet enrolled. It is personal device
 * guidance, not tenant activation state: enrollment is per device per
 * recipient by design.
 */
function PushEnrollmentHint() {
  const vapidKey = usePushVapidKeyQuery();
  const [unenrolled, setUnenrolled] = useState(false);

  useEffect(() => {
    if (detectPushSupport() !== 'supported') return;
    let cancelled = false;
    void currentBrowserPushEndpoint().then((endpoint) => {
      if (!cancelled) setUnenrolled(!endpoint);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!unenrolled || !vapidKey.data?.enabled) return null;

  return (
    <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
      This device does not receive order alert interruptions yet. Enable them in{' '}
      <Link
        to="/notifications/preferences"
        className="font-medium text-foreground underline underline-offset-2"
      >
        alert preferences
      </Link>
      . Notification history always records every alert either way.
    </div>
  );
}

export default function NotificationsRoute() {
  const query = useMerchantNotificationsQuery();
  const markAll = useMarkAllNotificationsReadMutation();
  const items = query.data?.items ?? [];
  const unreadCount = query.data?.unreadCount ?? 0;

  return (
    <MerchantPage width="narrow">
      <MerchantPageHeader
        title="Notifications"
        description="Order alerts for your staff account. Opening a notification never confirms or changes an order; actions happen on the order page."
        metadata={
          <span>{unreadCount === 0 ? 'No unread notifications' : `${unreadCount} unread`}</span>
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/notifications/preferences">Alert preferences</Link>
            </Button>
            {unreadCount > 0 ? (
              <MerchantButton
                type="button"
                variant="outline"
                disabled={markAll.isPending}
                onClick={() => markAll.mutate()}
              >
                Mark all read
              </MerchantButton>
            ) : null}
          </>
        }
      />

      <PushEnrollmentHint />

      <MerchantSection
        title="History"
        description="Newest first. Status badges always show the current order state, not the state at alert time."
      >
        {query.isPending ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              Loading notifications…
            </CardContent>
          </Card>
        ) : query.isError ? (
          <Card>
            <CardContent className="py-8 text-center" role="alert">
              <p className="text-sm text-muted-foreground">
                Notifications could not be loaded. Check your connection and try again.
              </p>
              <button
                type="button"
                onClick={() => void query.refetch()}
                className="mt-4 min-h-11 rounded-lg border border-border px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
              >
                Try again
              </button>
            </CardContent>
          </Card>
        ) : items.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">No notifications yet</CardTitle>
              <CardDescription>
                When a new order arrives for your store, the alert appears here even if push
                notifications are unavailable or turned off.
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <NotificationRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </MerchantSection>
    </MerchantPage>
  );
}
