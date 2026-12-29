import { useState } from 'react';
import { Link } from 'react-router';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  LabelList,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  CreditCard,
  PackageCheck,
  ShoppingCart,
  TrendingUp,
  Wallet,
} from 'lucide-react';

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@spareparts/ui/components/ui/chart';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import type {
  TenantDashboardTrendsResponse,
  TenantDashboardTrendsWindow,
} from '@spareparts/contracts/tenant';

import {
  minorToDecimal,
  paymentTrendRows,
  revenueTrendsByCurrency,
  statusDistributionRows,
  useMerchantDashboardTrendsQuery,
  type MerchantDashboardResponse,
} from '../../lib/dashboard';
import { formatDate, formatMoney } from '../../lib/format';
import { MerchantButton } from '../page';

const WINDOWS: Array<{ id: TenantDashboardTrendsWindow; label: string }> = [
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
];

function formatAxisDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${date}T00:00:00.000Z`));
}

function compactNumber(value: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(
    value,
  );
}

function DrilldownLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <div className="mt-3">
      <MerchantButton asChild variant="link" size="sm" className="px-0">
        <Link to={to}>{children}</Link>
      </MerchantButton>
    </div>
  );
}

interface ChartCardProps {
  title: string;
  period: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

function ChartCard({ title, period, icon, children, className = '' }: ChartCardProps) {
  return (
    <section className={`min-w-0 overflow-hidden rounded-xl border bg-card p-4 sm:p-5 ${className}`} aria-label={title}>
      <div className="mb-3 flex min-w-0 items-center justify-between gap-2 [&>*]:min-w-0">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          {icon}
          {title}
        </h3>
        <span className="text-xs text-muted-foreground">{period}</span>
      </div>
      {children}
    </section>
  );
}

function ChartEmpty({ message }: { message: string }) {
  return <p className="py-10 text-center text-xs text-muted-foreground">{message}</p>;
}

function TrendLoading() {
  return (
    <div role="status">
      <span className="sr-only">Loading dashboard trends</span>
      <Skeleton className="h-56 w-full" />
    </div>
  );
}

function RevenueTrendCharts({ data }: { data: TenantDashboardTrendsResponse }) {
  const series = revenueTrendsByCurrency(data);

  if (series.length === 0) {
    return <ChartEmpty message="No completed sales in this window." />;
  }

  return (
    <div className="grid gap-5">
      {series.map((entry) => {
        const config = {
          revenue: { label: `Revenue (${entry.currency})`, color: 'var(--chart-1)' },
        } satisfies ChartConfig;
        const gradientId = `merchant-revenue-${entry.currency}`;
        const totalMinor = entry.points
          .reduce((sum, point) => sum + BigInt(point.amountMinor), BigInt(0))
          .toString();
        const totalText = formatMoney(minorToDecimal(totalMinor), entry.currency);

        return (
          <div key={entry.currency} className="min-w-0">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs text-muted-foreground">{entry.currency} daily revenue</p>
              <p className="text-sm font-semibold tabular-nums">{totalText}</p>
            </div>
            <ChartContainer config={config} className="h-56 w-full sm:h-64">
              <AreaChart accessibilityLayer data={entry.points} margin={{ left: 4, right: 8 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--color-revenue)" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="var(--color-revenue)" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={formatAxisDate}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={28}
                  padding={{ left: 14, right: 14 }}
                />
                <YAxis
                  tickFormatter={(value) => compactNumber(Number(value))}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(label) => formatDate(String(label)) ?? String(label)}
                      formatter={(_value, _name, item) => {
                        const point = item.payload as { amountMinor?: string; currency?: string };
                        return (
                          <>
                            <span className="mr-auto text-muted-foreground">
                              Revenue ({point.currency ?? entry.currency})
                            </span>
                            <span className="font-medium tabular-nums text-foreground">
                              {formatMoney(
                                minorToDecimal(point.amountMinor ?? '0'),
                                point.currency ?? entry.currency,
                              ) ?? '0'}
                            </span>
                          </>
                        );
                      }}
                    />
                  }
                />
                <Area
                  dataKey="amount"
                  name={`Revenue (${entry.currency})`}
                  type="monotone"
                  stroke="var(--color-revenue)"
                  fill={`url(#${gradientId})`}
                  strokeWidth={2}
                />
              </AreaChart>
            </ChartContainer>
            <p className="sr-only">
              Revenue trend for {entry.currency}, totaling {totalText} between{' '}
              {formatDate(data.startDate)} and {formatDate(data.endDate)}.
            </p>
          </div>
        );
      })}
    </div>
  );
}

function OrdersTrendChart({ data }: { data: TenantDashboardTrendsResponse }) {
  const config = {
    count: { label: 'Orders', color: 'var(--chart-2)' },
  } satisfies ChartConfig;
  const total = data.ordersDaily.reduce((sum, point) => sum + point.count, 0);

  return (
    <>
      <ChartContainer config={config} className="h-52 w-full">
        <AreaChart accessibilityLayer data={data.ordersDaily} margin={{ left: 4, right: 8 }}>
          <defs>
            <linearGradient id="merchant-orders" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--color-count)" stopOpacity={0.32} />
              <stop offset="95%" stopColor="var(--color-count)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={formatAxisDate}
            tickLine={false}
            axisLine={false}
            minTickGap={28}
            padding={{ left: 14, right: 14 }}
          />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(label) => formatDate(String(label)) ?? String(label)}
              />
            }
          />
          <Area
            dataKey="count"
            name="Orders"
            type="monotone"
            stroke="var(--color-count)"
            fill="url(#merchant-orders)"
            strokeWidth={2}
          />
        </AreaChart>
      </ChartContainer>
      <p className="mt-2 text-xs text-muted-foreground">
        {total} {total === 1 ? 'order' : 'orders'} placed in this window.
      </p>
    </>
  );
}

function PaymentTrendChart({ data }: { data: TenantDashboardTrendsResponse }) {
  const rows = paymentTrendRows(data.paymentOutcomesDaily);
  const config = {
    succeededCount: { label: 'Succeeded', color: 'var(--status-success)' },
    failedCount: { label: 'Failed or expired', color: 'var(--destructive)' },
  } satisfies ChartConfig;

  return (
    <ChartContainer config={config} className="h-52 w-full">
      <AreaChart accessibilityLayer data={rows} margin={{ left: 4, right: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={formatAxisDate}
          tickLine={false}
          axisLine={false}
          minTickGap={28}
          padding={{ left: 14, right: 14 }}
        />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(label) => formatDate(String(label)) ?? String(label)}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Area
          dataKey="succeededCount"
          name="Succeeded"
          type="monotone"
          stackId="payments"
          stroke="var(--color-succeededCount)"
          fill="var(--color-succeededCount)"
          fillOpacity={0.35}
          strokeWidth={2}
        />
        <Area
          dataKey="failedCount"
          name="Failed or expired"
          type="monotone"
          stackId="payments"
          stroke="var(--color-failedCount)"
          fill="var(--color-failedCount)"
          fillOpacity={0.28}
          strokeWidth={2}
        />
      </AreaChart>
    </ChartContainer>
  );
}

function PaymentOutcomesDonut({ data }: { data: MerchantDashboardResponse }) {
  const rows = [
    {
      key: 'succeeded',
      name: 'Succeeded',
      value: data.payments.succeededLast7dCount,
      fill: 'var(--color-succeeded)',
    },
    {
      key: 'failed',
      name: 'Failed or expired',
      value: data.payments.failedLast7dCount,
      fill: 'var(--color-failed)',
    },
  ].filter((row) => row.value > 0);
  const config = {
    succeeded: { label: 'Succeeded', color: 'var(--status-success)' },
    failed: { label: 'Failed or expired', color: 'var(--destructive)' },
  } satisfies ChartConfig;
  const rate =
    data.payments.successRateLast7d !== null
      ? Math.round(data.payments.successRateLast7d * 100)
      : null;

  if (rate === null) {
    return <ChartEmpty message="No payment attempts in the last 7 days." />;
  }

  return (
    <div>
      <div className="relative">
        <ChartContainer config={config} className="mx-auto h-52 max-w-64">
          <PieChart accessibilityLayer>
            <ChartTooltip content={<ChartTooltipContent hideLabel />} />
            <Pie
              data={rows}
              dataKey="value"
              nameKey="name"
              innerRadius="68%"
              outerRadius="95%"
              strokeWidth={1}
            >
              {rows.map((row) => (
                <Cell key={row.key} fill={row.fill} />
              ))}
            </Pie>
          </PieChart>
        </ChartContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular-nums">{rate}%</span>
          <span className="text-xs text-muted-foreground">success</span>
        </div>
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-2 text-center text-xs" aria-label="Payment outcomes">
        <li className="rounded-lg bg-muted/45 p-2">
          <span className="block text-muted-foreground">Succeeded</span>
          <span className="font-semibold tabular-nums">{data.payments.succeededLast7dCount}</span>
        </li>
        <li className="rounded-lg bg-muted/45 p-2">
          <span className="block text-muted-foreground">Failed or expired</span>
          <span className="font-semibold tabular-nums">{data.payments.failedLast7dCount}</span>
        </li>
      </ul>
    </div>
  );
}

function StatusBarChart({
  rows,
  color,
  emptyMessage,
}: {
  rows: ReturnType<typeof statusDistributionRows>;
  color: string;
  emptyMessage: string;
}) {
  const config = {
    count: { label: 'Count', color },
  } satisfies ChartConfig;

  if (rows.length === 0) return <ChartEmpty message={emptyMessage} />;

  return (
    <>
      <ChartContainer config={config} className="h-52 w-full">
        <BarChart
          accessibilityLayer
          data={rows}
          layout="vertical"
          margin={{ left: 8, right: 12, top: 4, bottom: 4 }}
        >
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis
            type="category"
            dataKey="label"
            width={112}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11 }}
          />
          <ChartTooltip content={<ChartTooltipContent hideLabel />} />
          <Bar dataKey="count" name="Count" fill="var(--color-count)" radius={[0, 4, 4, 0]}>
            <LabelList dataKey="count" position="right" className="fill-foreground text-xs" />
          </Bar>
        </BarChart>
      </ChartContainer>
      <ul className="sr-only">
        {rows.map((row) => (
          <li key={row.status}>
            {row.label}: {row.count}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Renders server-backed merchant analytics charts without replacing the action-first summary.
 *
 * @param props - Component props.
 * @param props.data - Validated current dashboard snapshot.
 * @returns The dashboard analytics visualization section.
 */
export function MerchantDashboardVisualizations({ data }: { data: MerchantDashboardResponse }) {
  const [windowOption, setWindowOption] = useState<TenantDashboardTrendsWindow>('30d');
  const trendsQuery = useMerchantDashboardTrendsQuery(windowOption);
  const period = WINDOWS.find((option) => option.id === windowOption)?.label ?? '30 days';

  return (
    <section aria-labelledby="merchant-dashboard-analytics" className="grid gap-4">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="merchant-dashboard-analytics" className="text-base font-semibold">
            Business analytics
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Sales and order trends for your store.
          </p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Trend window">
          {WINDOWS.map((option) => (
            <MerchantButton
              key={option.id}
              type="button"
              size="sm"
              variant={windowOption === option.id ? 'secondary' : 'outline'}
              aria-pressed={windowOption === option.id}
              onClick={() => setWindowOption(option.id)}
            >
              {option.label}
            </MerchantButton>
          ))}
        </div>
      </div>

      {trendsQuery.isError && !trendsQuery.data ? (
        <div className="rounded-xl border bg-card p-4" role="alert">
          <p className="text-sm font-medium">Trend analytics could not be loaded</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Current operational figures remain available. Retry loading trends in a moment.
          </p>
          <MerchantButton
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => void trendsQuery.refetch()}
          >
            Retry trends
          </MerchantButton>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          title="Revenue trend"
          period={period}
          icon={<TrendingUp aria-hidden="true" className="size-4 text-muted-foreground" />}
          className="xl:col-span-2"
        >
          {trendsQuery.isPending && !trendsQuery.data ? (
            <TrendLoading />
          ) : trendsQuery.data ? (
            <RevenueTrendCharts data={trendsQuery.data} />
          ) : (
            <ChartEmpty message="Revenue trend data is unavailable." />
          )}
          <DrilldownLink to="/payments">Review payment records</DrilldownLink>
        </ChartCard>

        <ChartCard
          title="Orders trend"
          period={period}
          icon={<ShoppingCart aria-hidden="true" className="size-4 text-muted-foreground" />}
        >
          {trendsQuery.isPending && !trendsQuery.data ? (
            <TrendLoading />
          ) : trendsQuery.data ? (
            <OrdersTrendChart data={trendsQuery.data} />
          ) : (
            <ChartEmpty message="Order trend data is unavailable." />
          )}
          <DrilldownLink to="/orders">Review orders</DrilldownLink>
        </ChartCard>

        <ChartCard
          title="Payment outcome trend"
          period={period}
          icon={<CreditCard aria-hidden="true" className="size-4 text-muted-foreground" />}
        >
          {trendsQuery.isPending && !trendsQuery.data ? (
            <TrendLoading />
          ) : trendsQuery.data ? (
            <PaymentTrendChart data={trendsQuery.data} />
          ) : (
            <ChartEmpty message="Payment trend data is unavailable." />
          )}
          <DrilldownLink to="/payments">Review payment outcomes</DrilldownLink>
        </ChartCard>

        <ChartCard
          title="Payment success"
          period="last 7 days"
          icon={<Wallet aria-hidden="true" className="size-4 text-muted-foreground" />}
        >
          <PaymentOutcomesDonut data={data} />
          <DrilldownLink to="/payments">Review payments</DrilldownLink>
        </ChartCard>

        <ChartCard
          title="Order status distribution"
          period="right now"
          icon={<BarChart3 aria-hidden="true" className="size-4 text-muted-foreground" />}
        >
          <StatusBarChart
            rows={statusDistributionRows(data.orders.byStatus)}
            color="var(--chart-3)"
            emptyMessage="No orders have been placed yet."
          />
          <DrilldownLink to="/orders">Review orders</DrilldownLink>
        </ChartCard>

        <ChartCard
          title="Fulfillment status distribution"
          period="right now"
          icon={<PackageCheck aria-hidden="true" className="size-4 text-muted-foreground" />}
        >
          <StatusBarChart
            rows={statusDistributionRows(data.fulfillment.byStatus)}
            color="var(--chart-4)"
            emptyMessage="No fulfillment work exists yet."
          />
          <DrilldownLink to="/fulfillment">Review fulfillment work</DrilldownLink>
        </ChartCard>
      </div>
    </section>
  );
}
