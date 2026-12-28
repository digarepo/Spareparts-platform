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

import { useQueryClient } from '@tanstack/react-query';
import { Loader2, RefreshCw } from 'lucide-react';

import type { Route } from './+types/dashboard';

import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantButton,
} from '../components/page';
import { ActivationChecklist } from '../components/dashboard/activation-checklist';
import { MerchantDashboardVisualizations } from '../components/dashboard/dashboard-visualizations';
import { MerchantDashboardHome } from '../components/dashboard/dashboard-mobile-home';
import { MerchantDataDegradedBanner } from '../components/states/merchant-data-degraded-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { useMerchantDashboardQuery, type MerchantDashboardResponse } from '../lib/dashboard';
import { useMerchantSettingsQuery } from '../lib/settings';
import { merchantQueryKeys } from '../lib/query/keys';

/**
 * Provides document metadata for the dashboard route.
 *
 * @param _ - React Router metadata arguments, currently unused.
 * @returns Static dashboard metadata.
 */
export function meta(_: Route.MetaArgs) {
  return [
    { title: 'Dashboard · LeMekina merchant' },
    { name: 'description', content: 'Store overview and operational snapshot.' },
  ];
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
      <div className="mb-3 flex min-w-0 items-center justify-between gap-2 [&>*]:min-w-0">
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

function DashboardContent({
  data,
  onRefresh,
  refreshing,
  refreshFailed,
}: {
  data: MerchantDashboardResponse;
  onRefresh: () => void;
  refreshing: boolean;
  refreshFailed: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6 [&>*]:min-w-0">
      <MerchantDashboardHome
        data={data}
        onRefresh={onRefresh}
        refreshing={refreshing}
        refreshFailed={refreshFailed}
      />
      <MerchantDashboardVisualizations data={data} />
    </div>
  );
}

/**
 * Renders the tenant dashboard overview inside the merchant shell.
 *
 * @returns The action-first widget grid with explicit operational states.
 */
export default function DashboardRoute() {
  const queryClient = useQueryClient();
  const settingsQuery = useMerchantSettingsQuery();
  const lifecycleStatus = settingsQuery.data?.status;
  const operationsLocked = lifecycleStatus !== undefined && lifecycleStatus !== 'active';
  const dashboardQuery = useMerchantDashboardQuery({ enabled: !operationsLocked });
  const degradation = evaluateAdminDataDegradation(
    dashboardQuery.isError ? dashboardQuery.error : undefined,
    Boolean(dashboardQuery.data),
  );

  const refreshDashboard = () =>
    void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.dashboard() });

  return (
    <MerchantPage className="max-lg:gap-4 max-lg:px-4 max-lg:pt-0">
      {/* The visible heading, freshness line, full-width refresh and divider
          are desktop composition. Mobile keeps an accessible heading while the
          hero owns the first screen. */}
      <h1 className="sr-only lg:hidden">Dashboard</h1>
      <div className="max-lg:hidden">
        <MerchantPageHeader
          title="Dashboard"
          description=""
          metadata={
            <MerchantLastRefreshed refreshedAt={dashboardQuery.dataUpdatedAt || undefined} />
          }
          actions={
            <MerchantButton
              type="button"
              variant="outline"
              onClick={refreshDashboard}
              disabled={dashboardQuery.isFetching}
            >
              <RefreshCw
                aria-hidden="true"
                className={dashboardQuery.isFetching ? 'animate-spin' : undefined}
              />
              {dashboardQuery.isFetching ? 'Refreshing…' : 'Refresh'}
            </MerchantButton>
          }
        />
      </div>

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
                  window.location.href = '/settings/verification';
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
            onClick={() =>
              void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.dashboard() })
            }
          >
            Retry
          </MerchantButton>
        </div>
      ) : null}

      {!operationsLocked && dashboardQuery.data ? (
        <DashboardContent
          data={dashboardQuery.data}
          onRefresh={refreshDashboard}
          refreshing={dashboardQuery.isFetching}
          refreshFailed={dashboardQuery.isError}
        />
      ) : null}

      {/* Outstanding activation or compliance items follow the operational
          content so today's sales always leads the mobile viewport. Critical
          restrictions still lead through the operations-locked panel above. */}
      {lifecycleStatus === 'active' &&
      dashboardQuery.data &&
      !dashboardQuery.data.activation.setupComplete ? (
        <ActivationChecklist activation={dashboardQuery.data.activation} />
      ) : null}
    </MerchantPage>
  );
}
