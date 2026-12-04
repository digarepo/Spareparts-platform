import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';

import { Button } from '@spareparts/ui';

import { api, ApiError } from '../../lib/api';
import { useCustomer } from '../../lib/auth/customer-context';
import { OrderListViewSchema, type OrderListView } from '../../lib/contracts';
import { formatDate, formatMoney } from '../../lib/format';
import { queryKeys } from '../../lib/query';
import { AppErrorState } from '../../shared/components/app-error-state';
import { StatusPill } from '../../shared/components/status-pill';
import { ROUTES } from '../../shell/nav';

/**
 * Order history (STOREUI12-101).
 *
 * @remarks
 * Requires sign-in — unauthenticated visitors get a sign-in prompt,
 * never a hard error.
 */
export function OrdersPage() {
  const { isAuthenticated, session } = useCustomer();

  const query = useQuery({
    queryKey: queryKeys.orders(session?.label ?? 'me'),
    enabled: isAuthenticated,
    queryFn: () => api.get<OrderListView>('/orders', {}, OrderListViewSchema),
  });

  if (!isAuthenticated) {
    return (
      <div className="mx-auto flex max-w-sm flex-col gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">Sign in to see your orders</h1>
        <p className="text-sm text-muted-foreground">Order history is tied to your account.</p>
        <Button asChild className="mx-auto mt-2">
          <Link to={ROUTES.account}>Sign in</Link>
        </Button>
      </div>
    );
  }

  if (query.isError) {
    return <AppErrorState error={query.error} onRetry={() => query.refetch()} />;
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold tracking-tight text-foreground">Orders</h1>
      {query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : query.data && query.data.orders.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {query.data.orders.map((order) => (
            <li key={order.id}>
              <Link
                to={ROUTES.orderDetail(order.id)}
                className="flex min-h-16 items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs text-muted-foreground">{order.id}</p>
                  <p className="text-sm text-foreground">
                    {formatDate(order.timestamps.createdAt)} · {order.items.length}{' '}
                    {order.items.length === 1 ? 'item' : 'items'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                  <StatusPill status={order.statusLabel} />
                  <span className="text-sm font-medium tabular-nums text-foreground">
                    {formatMoney(order.totals.totalAmount)}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">No orders yet.</p>
          <Button asChild variant="outline" className="mt-4 min-h-11 sm:min-h-10">
            <Link to={ROUTES.home}>Browse parts</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
