import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Mail } from 'lucide-react';

import { Button } from '@spareparts/ui';
import { api } from '../../lib/api';
import { useCustomer } from '../../lib/auth/customer-context';
import { NotificationListViewSchema, type NotificationListView } from '../../lib/contracts';
import { formatDateTime } from '../../lib/format';
import { queryKeys } from '../../lib/query';
import { AppErrorState } from '../../shared/components/app-error-state';
import { StatusPill } from '../../shared/components/status-pill';
import { ROUTES } from '../../shell/nav';

const TEMPLATE_LABELS: Record<string, string> = {
  order_confirmation: 'Order confirmation',
  staff_invite: 'Account invitation',
  tenant_lifecycle: 'Seller account update',
};

/** Customer-owned outbound notification delivery history. */
export function NotificationsPage() {
  const { isAuthenticated, session } = useCustomer();
  const query = useQuery({
    queryKey: queryKeys.notifications(session?.label ?? 'me'),
    enabled: isAuthenticated,
    queryFn: () => api.get<NotificationListView>('/notifications', {}, NotificationListViewSchema),
  });

  if (!isAuthenticated) {
    return (
      <div className="mx-auto flex max-w-sm flex-col gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">Sign in to see notifications</h1>
        <p className="text-sm text-muted-foreground">
          Order updates and notices are tied to your account.
        </p>
        <Button asChild className="mx-auto mt-2 min-h-11 sm:min-h-10">
          <Link to={ROUTES.account}>Sign in</Link>
        </Button>
      </div>
    );
  }

  if (query.isError) {
    return <AppErrorState error={query.error} onRetry={() => query.refetch()} />;
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Notifications</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Delivery history for notifications sent to your account email. Order status remains
          authoritative on the orders page.
        </p>
      </div>

      {query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading notifications...</p>
      ) : query.data && query.data.notifications.length > 0 ? (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {query.data.notifications.map((notification) => (
            <li key={notification.id} className="flex items-start gap-3 px-4 py-3">
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Mail className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-foreground">
                    {TEMPLATE_LABELS[notification.template] ?? notification.template}
                  </p>
                  <StatusPill status={notification.status} />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {notification.channel} ·{' '}
                  <time dateTime={notification.createdAt}>
                    {formatDateTime(notification.createdAt)}
                  </time>
                </p>
                {notification.correlationId && (
                  <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                    Reference: {notification.correlationId}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">
            No notifications have been sent to this account yet.
          </p>
          <Button asChild variant="outline" className="mt-4 min-h-11 sm:min-h-10">
            <Link to={ROUTES.orders}>View orders</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
