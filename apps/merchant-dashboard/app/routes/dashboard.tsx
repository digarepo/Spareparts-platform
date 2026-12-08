/**
 * Defines the tenant dashboard overview route.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/dashboard` — "how is my business doing right now".
 * - **Authority:** validated `/tenant/dashboard` server-computed snapshot only.
 * - **Design:** action-first hierarchy following industry seller-dashboard practice
 *   (Amazon Seller Central, Flipkart): attention-needed counts lead, business pulse
 *   metrics follow, every figure carries explicit period framing.
 * - **Invariants:** widgets render explicit loading/empty/error/degraded states;
 *   figures are never extrapolated or fabricated.
 */

import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Loader2,
  Package,
  Truck,
} from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';

import type { Route } from './+types/dashboard';

import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantButton,
} from '../components/page';
import { ActivationChecklist } from '../components/dashboard/activation-checklist';
import { MerchantDataDegradedBanner } from '../components/states/merchant-data-degraded-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { formatMoney } from '../lib/format';
import { useMerchantDashboardQuery, type MerchantDashboardResponse } from '../lib/dashboard';
import { useMerchantSettingsQuery } from '../lib/settings';

/**
 * Provides document metadata for the dashboard route.
 *
 * @param _ - React Router metadata arguments, currently unused.
 * @returns Static dashboard metadata.
 */
export function meta(_: Route.MetaArgs) {
  return [
    { title: 'Dashboard · Spareparts merchant' },
    { name: 'description', content: 'Store overview and operational snapshot.' },
  ];
}

function minorToDecimal(amountMinor: string): string {
  const value = BigInt(amountMinor);
  const whole = value / BigInt(100);
  const fraction = value % BigInt(100);
  return `${whole}.${fraction.toString().padStart(2, '0')}`;
}

function formatCurrencyAmounts(
  amounts: readonly { currency: string; amountMinor: string }[],
): string {
  if (amounts.length === 0) return '';
  return amounts
    .map((entry) => formatMoney(minorToDecimal(entry.amountMinor), entry.currency) ?? '')
    .filter(Boolean)
    .join(' · ');
}

interface WidgetFrameProps {
  title: string;
  period: string;
  icon: React.ReactNode;
  tone?: 'default' | 'attention' | 'positive';
  children: React.ReactNode;
}

/**
 * Shared widget frame enforcing consistent period framing and attention tone.
 */
function WidgetFrame({ title, period, icon, tone = 'default', children }: WidgetFrameProps) {
  return (
    <section
      className={`rounded-xl border bg-card p-4 sm:p-5 ${
        tone === 'attention' ? 'border-warning-border' : ''
      }`}
      aria-label={title}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          {icon}
          {title}
        </h2>
        <span className="text-xs text-muted-foreground">{period}</span>
      </div>
      {children}
    </section>
  );
}

function WidgetLoading() {
  return (
    <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground" role="status">
      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
      Loading…
    </div>
  );
}

function BigNumber({ value, label }: { value: number; label: string }) {
  return (
    <div>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
      <span className="ml-1.5 text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

function DashboardContent({ data }: { data: MerchantDashboardResponse }) {
  const { orders, revenue, inventory, fulfillment, payments } = data;

  const revenueTodayText = formatCurrencyAmounts(revenue.today);
  const revenueWeekText = formatCurrencyAmounts(revenue.last7d);
  const hasOrderActivity = orders.totalCount > 0;
  const paymentsRate =
    payments.successRateLast7d !== null ? Math.round(payments.successRateLast7d * 100) : null;

  return (
    <div className="grid gap-4">
      {/* Attention-needed row: what requires merchant action right now. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <WidgetFrame
          title="Open orders"
          period="right now"
          icon={<ClipboardList aria-hidden="true" className="size-4 text-muted-foreground" />}
          tone={orders.openCount > 0 ? 'attention' : 'default'}
        >
          {hasOrderActivity ? (
            <>
              <BigNumber
                value={orders.openCount}
                label={orders.openCount === 1 ? 'order' : 'orders'}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {orders.openCount > 0
                  ? 'Waiting for confirmation or processing.'
                  : 'Nothing waiting. New orders appear here.'}
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              No orders yet. Orders placed in the storefront appear here the moment they arrive.
            </p>
          )}
        </WidgetFrame>

        <WidgetFrame
          title="Fulfillment pipeline"
          period="right now"
          icon={<Package aria-hidden="true" className="size-4 text-muted-foreground" />}
          tone={fulfillment.awaitingProcessingCount > 0 ? 'attention' : 'default'}
        >
          <BigNumber
            value={fulfillment.awaitingProcessingCount}
            label={fulfillment.awaitingProcessingCount === 1 ? 'awaiting' : 'awaiting'}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {fulfillment.inProgressCount > 0
              ? `${fulfillment.inProgressCount} more being picked or packed.`
              : fulfillment.awaitingProcessingCount > 0
                ? 'Ready to pick and pack.'
                : 'The pipeline is clear.'}
          </p>
        </WidgetFrame>

        <WidgetFrame
          title="Inventory alerts"
          period="right now"
          icon={<AlertTriangle aria-hidden="true" className="size-4 text-muted-foreground" />}
          tone={
            inventory.lowStockCount > 0 || inventory.outOfStockCount > 0 ? 'attention' : 'default'
          }
        >
          {inventory.lowStockCount === 0 && inventory.outOfStockCount === 0 ? (
            <p className="text-xs text-muted-foreground">
              Stock levels are healthy. Items below their low-stock threshold appear here.
            </p>
          ) : (
            <>
              <BigNumber value={inventory.lowStockCount} label="low stock" />
              <p className="mt-1 text-xs text-muted-foreground">
                {inventory.outOfStockCount > 0
                  ? `${inventory.outOfStockCount} out of stock. Restock to keep selling.`
                  : 'Restock soon to avoid running out.'}
              </p>
              {inventory.lowStockItems.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {inventory.lowStockItems.slice(0, 3).map((item) => (
                    <li
                      key={item.catalogVariantId}
                      className="flex justify-between gap-2 text-xs text-muted-foreground"
                    >
                      <code className="truncate">{item.catalogVariantId}</code>
                      <span className="shrink-0 tabular-nums">{item.availableQuantity} left</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </WidgetFrame>
      </div>

      {/* Pulse row: how the business is performing. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <WidgetFrame
          title="Revenue"
          period="today"
          icon={<CreditCard aria-hidden="true" className="size-4 text-muted-foreground" />}
        >
          {revenueTodayText ? (
            <span className="text-2xl font-semibold tabular-nums">{revenueTodayText}</span>
          ) : (
            <p className="text-xs text-muted-foreground">No completed sales yet today.</p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">
            {revenueWeekText
              ? `${revenueWeekText} over the last 7 days.`
              : 'No sales in the last 7 days.'}
          </p>
        </WidgetFrame>

        <WidgetFrame
          title="Payment outcomes"
          period="last 7 days"
          icon={
            paymentsRate !== null && paymentsRate < 90 ? (
              <AlertTriangle aria-hidden="true" className="size-4 text-status-warning" />
            ) : (
              <CheckCircle2 aria-hidden="true" className="size-4 text-muted-foreground" />
            )
          }
        >
          {paymentsRate === null ? (
            <p className="text-xs text-muted-foreground">
              No payment attempts yet. Success and failure rates appear once customers pay.
            </p>
          ) : (
            <>
              <span className="text-2xl font-semibold tabular-nums">{paymentsRate}%</span>
              <span className="ml-1.5 text-xs text-muted-foreground">success rate</span>
              <p className="mt-1 text-xs text-muted-foreground">
                {payments.succeededLast7dCount} succeeded
                {payments.failedLast7dCount > 0 ? `, ${payments.failedLast7dCount} failed` : ''}.
              </p>
            </>
          )}
        </WidgetFrame>

        <WidgetFrame
          title="Shipments"
          period="right now"
          icon={<Truck aria-hidden="true" className="size-4 text-muted-foreground" />}
        >
          {orders.inTransitCount > 0 ? (
            <>
              <BigNumber value={orders.inTransitCount} label="in transit" />
              <p className="mt-1 text-xs text-muted-foreground">
                {orders.deliveredLast7dCount > 0
                  ? `${orders.deliveredLast7dCount} delivered in the last 7 days.`
                  : 'On the way to customers.'}
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              {orders.deliveredLast7dCount > 0
                ? `${orders.deliveredLast7dCount} delivered in the last 7 days. Nothing currently in transit.`
                : 'Nothing in transit. Shipped orders track here until delivery.'}
            </p>
          )}
        </WidgetFrame>
      </div>
    </div>
  );
}

/**
 * Renders the tenant dashboard overview inside the merchant shell.
 *
 * @returns The action-first widget grid with explicit operational states.
 */
export default function DashboardRoute() {
  const settingsQuery = useMerchantSettingsQuery();
  const lifecycleStatus = settingsQuery.data?.status;
  const operationsLocked = lifecycleStatus !== undefined && lifecycleStatus !== 'active';
  const dashboardQuery = useMerchantDashboardQuery({ enabled: !operationsLocked });
  const degradation = evaluateAdminDataDegradation(
    dashboardQuery.isError ? dashboardQuery.error : undefined,
    Boolean(dashboardQuery.data),
  );

  return (
    <MerchantPage>
      <MerchantPageHeader
        eyebrow="Store overview"
        title="Dashboard"
        description="How your business is doing right now."
        metadata={
          <>
            <Badge variant="secondary">Store scope</Badge>
            <MerchantLastRefreshed refreshedAt={dashboardQuery.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          <MerchantButton
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void dashboardQuery.refetch()}
            disabled={dashboardQuery.isFetching}
          >
            Refresh
          </MerchantButton>
        }
      />

      {degradation.mode === 'stale' ? (
        <MerchantDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={dashboardQuery.dataUpdatedAt}
          onRetry={() => void dashboardQuery.refetch()}
        />
      ) : null}

      {operationsLocked ? (
        <div className="rounded-xl border bg-card p-6">
          <h2 className="text-sm font-medium">
            {lifecycleStatus === 'pending'
              ? 'Your store is awaiting platform approval'
              : lifecycleStatus === 'suspended'
                ? 'This store is suspended'
                : 'This registration was rejected'}
          </h2>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground">
            {lifecycleStatus === 'pending'
              ? 'The platform reviews your compliance profile and license documents before activating the store. Complete every section in settings so reviewers can decide without follow-up. Orders, inventory, catalog, and fulfillment unlock the moment approval is granted.'
              : lifecycleStatus === 'suspended'
                ? 'The platform suspended selling operations for this store. Contact the platform for reinstatement.'
                : 'The platform rejected this onboarding registration. Contact the platform for guidance before registering again.'}
          </p>
          {lifecycleStatus === 'pending' ? (
            <div className="mt-4">
              <MerchantButton
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  window.location.href = '/settings';
                }}
              >
                Complete compliance settings
              </MerchantButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {!operationsLocked && dashboardQuery.isPending && !dashboardQuery.data ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {['a', 'b', 'c'].map((key) => (
            <WidgetFrame key={key} title="Loading" period="" icon={null}>
              <WidgetLoading />
            </WidgetFrame>
          ))}
        </div>
      ) : null}

      {!operationsLocked && dashboardQuery.isError && !dashboardQuery.data ? (
        <div className="rounded-xl border bg-card p-6 text-center" role="alert">
          <p className="text-sm font-medium">The dashboard could not be loaded</p>
          <p className="mt-1 text-xs text-muted-foreground">
            The service may be temporarily unavailable. Your data is safe; retry in a moment.
          </p>
          <MerchantButton
            type="button"
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => void dashboardQuery.refetch()}
          >
            Retry
          </MerchantButton>
        </div>
      ) : null}

      {lifecycleStatus === 'active' &&
      dashboardQuery.data &&
      !dashboardQuery.data.activation.setupComplete ? (
        <ActivationChecklist activation={dashboardQuery.data.activation} />
      ) : null}

      {!operationsLocked && dashboardQuery.data ? (
        <DashboardContent data={dashboardQuery.data} />
      ) : null}
    </MerchantPage>
  );
}
