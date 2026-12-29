/**
 * Defines the task-oriented merchant dashboard home composition.
 *
 * @remarks
 * - **Scope:** merchant-dashboard dashboard content, all viewports.
 * - **Authority:** validated `/tenant/dashboard` snapshot and tenant order
 *   list only; figures are never extrapolated or fabricated.
 * - **Design:** the approved hierarchy — today's performance, urgent work,
 *   quick actions, recent orders, then analytics. Actionable metrics
 *   navigate to the relevant filtered records.
 */

import { useNavigate } from 'react-router';

import {
  AlertTriangle,
  ChevronRight,
  ClipboardList,
  Package,
  PackageOpen,
  ClipboardCheck,
  Plus,
  RefreshCw,
} from 'lucide-react';

import { formatMoney } from '../../lib/format';
import type { MerchantDashboardResponse } from '../../lib/dashboard';
import { SalesHeroSparkline } from './sales-hero-sparkline';
import { MobileNotificationBell } from '../layout/mobile-notification-bell';
import { useMerchantOrdersQuery } from '../../lib/orders';
import type { TenantOrderSummary } from '@spareparts/contracts/checkout/tenant-order.schema';

/** Converts a minor-units string to the decimal string formatMoney expects. */
function minorUnitsToDecimal(amountMinor: string): string {
  const minor = BigInt(amountMinor);
  const whole = minor / 100n;
  const fraction = minor % 100n;
  return `${whole}.${fraction.toString().padStart(2, '0')}`;
}

/** Derives the short human display reference from the full order identifier. */
export function orderDisplayReference(id: string): string {
  return `#${id.slice(-6).toUpperCase()}`;
}

const STATUS_COPY: Record<string, string> = {
  pending: 'Awaiting confirmation',
  confirmed: 'Confirmed',
  in_progress: 'Being prepared',
  shipped: 'On the way',
  completed: 'Completed',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

export function orderStatusCopy(status: string): string {
  return STATUS_COPY[status] ?? status;
}

function QuickAction({
  icon,
  label,
  onClick,
  primary = false,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-11 min-w-0 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card px-2 py-3.5 text-[0.8125rem] font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 lg:min-h-10 lg:w-auto lg:flex-none lg:flex-row lg:gap-2.5 lg:rounded-lg lg:px-3.5 lg:py-2"
    >
      <span
        aria-hidden="true"
        className={`flex size-10 items-center justify-center rounded-xl lg:size-8 lg:rounded-lg ${
          primary
            ? 'bg-brand-gold text-brand-gold-foreground'
            : 'bg-secondary text-secondary-foreground'
        }`}
      >
        {icon}
      </span>
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}

function AttentionRow({
  icon,
  title,
  description,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:bg-accent active:bg-accent disabled:cursor-default"
    >
      <span
        aria-hidden="true"
        className="flex size-9 flex-none items-center justify-center rounded-lg bg-secondary text-secondary-foreground"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{description}</span>
      </span>
      {onClick ? (
        <ChevronRight aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
      ) : null}
    </button>
  );
}

function RecentOrderRow({ order, onClick }: { order: TenantOrderSummary; onClick: () => void }) {
  // Product-first, matching the Orders list row pattern: the first snapshot
  // product leads, the human reference and status carry context.
  const line = order.firstLine;
  const moreCount = order.lineCount - 1;
  const anchor = line ? line.productName : `Order ${orderDisplayReference(order.id)}`;
  const lineSummary = line
    ? `×${line.quantity.toLocaleString()}${moreCount > 0 ? ` · +${moreCount} more` : ''}`
    : `${order.totalItems} ${order.totalItems === 1 ? 'unit' : 'units'}`;
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:bg-accent active:bg-accent"
    >
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 block break-words text-sm font-medium" title={line?.productName}>
          {anchor}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {lineSummary} · {orderDisplayReference(order.id)} · {orderStatusCopy(order.status)}
        </span>
      </span>
      <span className="flex-none text-right text-sm font-semibold tabular-nums">
        {formatMoney(order.totalAmount)}
      </span>
    </button>
  );
}

/**
 * Renders the approved task-oriented dashboard content.
 *
 * @param props - Component props.
 * @param props.data - Validated dashboard snapshot.
 * @returns The dashboard composition.
 */
export function MerchantDashboardHome({
  data,
  onRefresh,
  refreshing = false,
  refreshFailed = false,
}: {
  data: MerchantDashboardResponse;
  onRefresh?: () => void;
  refreshing?: boolean;
  refreshFailed?: boolean;
}) {
  const navigate = useNavigate();
  const recentOrdersQuery = useMerchantOrdersQuery({ pageSize: 5 });
  const recentOrders = recentOrdersQuery.data?.orders ?? [];

  const { orders, inventory, fulfillment, revenue } = data;
  const todayRevenue = revenue.today[0];
  const lowStockCount = inventory.lowStockCount + inventory.outOfStockCount;
  const awaitingCount = orders.toConfirmCount + fulfillment.awaitingProcessingCount;

  return (
    <div className="flex min-w-0 flex-col gap-5 [&>*]:min-w-0">
      {/* Today: the store's performance at a glance. The icon-only refresh
          lives inside the hero on mobile so no header strip consumes the
          first screen. */}
      <section
        aria-label="Sales today"
        className="overflow-hidden rounded-2xl bg-gradient-to-br from-[oklch(0.29_0.06_252)] to-[oklch(0.38_0.08_250)] p-5 text-[oklch(0.97_0.004_248)]"
      >
        <div className="flex items-center gap-2">
          <p className="text-xs text-[oklch(0.97_0.004_248)]/80">Sales today</p>
          {/* Trailing action cluster: refresh and notifications share one
              predictable location with matching 40px targets, clear of the
              period label. */}
          <div className="-my-2 ml-auto flex items-center gap-1.5">
            {onRefresh ? (
              <button
                type="button"
                aria-label={refreshing ? 'Refreshing dashboard' : 'Refresh dashboard'}
                onClick={onRefresh}
                disabled={refreshing}
                className="flex size-10 flex-none items-center justify-center rounded-full bg-white/10 text-[oklch(0.97_0.004_248)] outline-none focus-visible:ring-1 focus-visible:ring-white active:opacity-70 disabled:opacity-50 lg:hidden"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={refreshing ? 'size-[18px] animate-spin' : 'size-[18px]'}
                />
              </button>
            ) : null}
            {/* Notification access composes into the hero rather than owning a
                shell strip: reserved trailing position, collision-free because
                the hero is the first element on the screen. */}
            <MobileNotificationBell className="border-transparent bg-white/15 text-[oklch(0.97_0.004_248)] shadow-none" />
          </div>
        </div>
        <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums">
          {todayRevenue
            ? formatMoney(minorUnitsToDecimal(todayRevenue.amountMinor), todayRevenue.currency)
            : 'ETB 0.00'}
        </p>
        {refreshFailed ? (
          <p className="mt-1 text-xs text-[oklch(0.97_0.004_248)]/80" role="status">
            Could not refresh. Figures may be out of date.
          </p>
        ) : null}
        <div className="mt-4 flex justify-between gap-3 border-t border-white/20 pt-3 text-sm [&>span]:min-w-0 [&>span]:truncate">
          <span>
            <b className="font-semibold tabular-nums">{orders.openCount}</b> open{' '}
            {orders.openCount === 1 ? 'order' : 'orders'}
          </span>
          <span>
            <b className="font-semibold tabular-nums">{orders.totalCount}</b> total orders
          </span>
        </div>
        <SalesHeroSparkline currency={todayRevenue?.currency} />
      </section>

      {/* Quick actions: the merchant's frequent daily operations. Mobile
          keeps the three-card grid; desktop composes them as a compact
          action row so they don't consume a full-height card band. */}
      <div className="grid grid-cols-3 gap-2 [grid-template-columns:repeat(3,minmax(0,1fr))] lg:flex lg:flex-wrap">
        <QuickAction
          icon={<Plus aria-hidden="true" className="size-5" />}
          label="Record sale"
          primary
          onClick={() => navigate('/sell')}
        />
        <QuickAction
          icon={<PackageOpen aria-hidden="true" className="size-5" />}
          label="Receive stock"
          onClick={() => navigate('/inventory/receive')}
        />
        <QuickAction
          icon={<ClipboardCheck aria-hidden="true" className="size-5" />}
          label="Count stock"
          onClick={() => navigate('/inventory/count')}
        />
      </div>

      {/* Urgent work requiring attention. */}
      <section aria-labelledby="dashboard-attention">
        <h2 id="dashboard-attention" className="text-base font-semibold">
          Needs attention
        </h2>
        <div className="mt-2 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {awaitingCount === 0 && lowStockCount === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">
              Nothing waiting. New orders and low stock appear here.
            </p>
          ) : null}
          {orders.toConfirmCount > 0 ? (
            <AttentionRow
              icon={<ClipboardList aria-hidden="true" className="size-5" />}
              title={`${orders.toConfirmCount} ${orders.toConfirmCount === 1 ? 'order' : 'orders'} to confirm`}
              description="Review new orders"
              onClick={() => navigate('/orders?status=pending')}
            />
          ) : null}
          {fulfillment.awaitingProcessingCount > 0 ? (
            <AttentionRow
              icon={<Package aria-hidden="true" className="size-5" />}
              title={`${fulfillment.awaitingProcessingCount} to prepare`}
              description="Pickup and delivery preparation"
              onClick={() => navigate('/fulfillment')}
            />
          ) : null}
          {lowStockCount > 0 ? (
            <AttentionRow
              icon={<AlertTriangle aria-hidden="true" className="size-5" />}
              title={
                [
                  inventory.lowStockCount > 0 ? `${inventory.lowStockCount} low` : '',
                  inventory.outOfStockCount > 0
                    ? `${inventory.outOfStockCount} out of stock`
                    : '',
                ]
                  .filter(Boolean)
                  .join(', ') || 'Stock review needed'
              }
              description="Restock to keep selling"
              onClick={() => navigate('/inventory')}
            />
          ) : null}
        </div>
      </section>

      {/* Recent orders with human-readable references. */}
      <section aria-labelledby="dashboard-recent">
        <div className="flex items-center justify-between">
          <h2 id="dashboard-recent" className="text-base font-semibold">
            Recent orders
          </h2>
          {orders.totalCount > 0 ? (
            <button
              type="button"
              onClick={() => navigate('/orders')}
              className="min-h-11 rounded-lg px-2 text-sm font-medium text-primary outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              View all
            </button>
          ) : null}
        </div>
        <div className="mt-1 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {recentOrdersQuery.isPending ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">Loading orders…</p>
          ) : null}
          {!recentOrdersQuery.isPending && recentOrders.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">
              No orders yet. Orders placed in the storefront appear here the moment they arrive.
            </p>
          ) : null}
          {recentOrders.map((order) => (
            <RecentOrderRow
              key={order.id}
              order={order}
              onClick={() => navigate(`/orders/${order.id}`)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
