import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';

import { api } from '../../lib/api';
import { useCustomer } from '../../lib/auth/customer-context';
import { OrderListViewSchema, type OrderListView } from '../../lib/contracts';
import { hasOrderAccess, orderAccessHeaders } from '../../lib/customer/order-access';
import { formatDate, formatMoney } from '../../lib/format';
import { queryKeys } from '../../lib/query';
import { AppErrorState } from '../../shared/components/app-error-state';
import { StatusPill } from '../../shared/components/status-pill';
import { ROUTES } from '../../shell/nav';
import { AccountAccessState } from './components/account-access-state';
import { GuestOrderClaimPanel } from './components/guest-order-claim-panel';

/**
 * Order history (STOREUI12-101).
 *
 * @remarks
 * Signed-in customers read through their session cookie. Guests read
 * through the cart-session possession token that owns their checkout —
 * the same credential that placed the order. Only visitors with no
 * credential at all get the sign-in prompt, never a hard error.
 */
export function OrdersPage() {
  const { status, isAuthenticated, session } = useCustomer();
  const customerKey = session?.accountId ?? 'guest';
  const canAccess = hasOrderAccess(isAuthenticated);

  const query = useQuery({
    queryKey: queryKeys.orders(customerKey),
    enabled: canAccess,
    queryFn: () =>
      api.get<OrderListView>(
        '/orders',
        { headers: orderAccessHeaders(isAuthenticated) },
        OrderListViewSchema,
      ),
  });

  if (!canAccess) {
    return (
      <AccountAccessState
        status={status}
        next={ROUTES.orders}
        title="Sign in to see your orders"
        body="Order history is tied to your account or to a guest checkout made in this browser."
      />
    );
  }

  if (query.isError) {
    return <AppErrorState error={query.error} onRetry={() => query.refetch()} />;
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold tracking-tight text-foreground">Orders</h1>
      {isAuthenticated ? (
        <GuestOrderClaimPanel />
      ) : (
        <p className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
          You are viewing guest orders tied to this browser. Create an account after checkout to
          keep access to your orders even if this browser session is lost.
        </p>
      )}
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
