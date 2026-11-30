/**
 * Defines the guarded `audit` admin route module.
 *
 * @remarks
 * Platform audit explorer over the normalized append-only feed. Filters are
 * URL state so results stay shareable; saved views persist per-staff filter
 * sets; export is a governed action that produces an auditable record.
 */

import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Download, RefreshCw, Save, Trash2 } from 'lucide-react';
import {
  ActivityTimestamp,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  DateTimeRangePicker,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  type DateRange,
} from '@spareparts/ui';
import type { AdminAuditFilters, AdminAuditSource } from '@spareparts/contracts/admin';
import type { Route } from './+types/audit';
import {
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { GovernanceActionDialog } from '../components/governance/governance-action-dialog';
import { usePlatformAuth } from '../lib/auth/platform-auth-context';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { getAdminRouteMeta } from '../lib/navigation';
import { statusVariant } from '../lib/status';
import { adminQueryKeys } from '../lib/query/keys';
import { useQueryClient } from '@tanstack/react-query';
import {
  AUDIT_ACT_PERMISSION,
  AUDIT_VIEW_PERMISSION,
  auditFiltersFromSearchParams,
  auditFiltersToSearchParams,
  createAuditSavedView,
  deleteAuditSavedView,
  downloadAuditCsv,
  useAdminAuditActionsQuery,
  useAdminAuditEventsQuery,
  useAdminAuditSavedViewsQuery,
  useAuditExportMutation,
} from '../lib/audit';

export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('audit');
}

const SOURCES: { id: AdminAuditSource; label: string }[] = [
  { id: 'auth', label: 'Sign-ins' },
  { id: 'staff', label: 'Staff governance' },
  { id: 'tenant', label: 'Tenant governance' },
  { id: 'search', label: 'Search governance' },
  { id: 'policy', label: 'Policy deployments' },
  { id: 'platform', label: 'Platform actions' },
];

function isoToDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function draftRange(filters: AdminAuditFilters): DateRange {
  return { from: isoToDate(filters.from), to: isoToDate(filters.to) };
}

function errorView(error: unknown, retry: () => void) {
  const view = describeAdminError(error);
  return (
    <div role="alert">
      <p className="text-sm font-medium">{view.title}</p>
      <p className="text-sm text-muted-foreground">{view.description}</p>
      {view.correlationId ? (
        <p className="mt-2 break-all font-mono text-xs">Reference: {view.correlationId}</p>
      ) : null}
      {view.retryable ? (
        <Button className="mt-3" variant="outline" onClick={retry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export default function AuditRoute() {
  const { state } = usePlatformAuth();
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const permissions =
    state.status === 'authenticated' ? new Set(state.user.permissions) : new Set<string>();
  const canView = permissions.has(AUDIT_VIEW_PERMISSION);
  const canAct = permissions.has(AUDIT_ACT_PERMISSION);

  const applied = auditFiltersFromSearchParams(params);
  const [draft, setDraft] = useState<AdminAuditFilters>(applied);
  const [saveOpen, setSaveOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [saveError, setSaveError] = useState<string>();
  const [exportOpen, setExportOpen] = useState(false);
  const [exportReason, setExportReason] = useState('');

  const events = useAdminAuditEventsQuery(applied, canView);
  const actions = useAdminAuditActionsQuery(canView);
  const views = useAdminAuditSavedViewsQuery(canView);
  const exportMutation = useAuditExportMutation();

  const degradation = evaluateAdminDataDegradation(
    events.isError ? events.error : undefined,
    Boolean(events.data),
  );
  const denied = degradation.mode === 'hidden';
  const refresh = () => {
    void events.refetch();
    void views.refetch();
    void actions.refetch();
  };
  const applyFilters = () => {
    const next = auditFiltersToSearchParams(draft);
    setParams(next.size ? next : new URLSearchParams());
  };
  const clearFilters = () => {
    setDraft({});
    setParams(new URLSearchParams());
  };
  const applyView = (filters: AdminAuditFilters) => {
    setDraft(filters);
    setParams(auditFiltersToSearchParams(filters));
  };
  const saveView = async () => {
    const name = viewName.trim();
    if (!name) return;
    setSaveError(undefined);
    try {
      await createAuditSavedView({ name, filters: applied });
      setSaveOpen(false);
      setViewName('');
      await queryClient.invalidateQueries({
        queryKey: [...adminQueryKeys.auditEvents({}), 'saved-views'],
      });
      void views.refetch();
    } catch {
      setSaveError('The saved view could not be stored. A view with this name may already exist.');
    }
  };
  const removeView = async (id: string) => {
    await deleteAuditSavedView(id);
    void views.refetch();
  };
  const exportReady = Boolean(applied.from && applied.to) && exportReason.trim().length > 0;
  const exportOutcome =
    exportMutation.status === 'success'
      ? {
          status: 'success' as const,
          title: 'Export recorded',
          description: 'The export was downloaded and recorded in the audit feed.',
          auditReference: exportMutation.data.exportReference,
          correlationId: exportMutation.data.correlationId,
        }
      : exportMutation.status === 'error'
        ? { status: 'error' as const, title: 'Export failed' }
        : null;

  const setDraftField = (key: keyof AdminAuditFilters, value: string | undefined) =>
    setDraft((current) => ({ ...current, [key]: value || undefined }));

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Audit explorer"
        description="A combined record of sign-ins and governance actions across the platform."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            {events.data ? <AdminLastRefreshed refreshedAt={events.dataUpdatedAt} /> : null}
          </>
        }
        actions={
          !denied ? (
            <>
              <Button
                disabled={events.isFetching}
                onClick={refresh}
                type="button"
                variant="outline"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={events.isFetching ? 'animate-spin' : undefined}
                />
                {events.isFetching ? 'Refreshing…' : 'Refresh'}
              </Button>
              {canAct ? (
                <Button variant="outline" onClick={() => setExportOpen(true)} type="button">
                  <Download aria-hidden="true" />
                  Export
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={events.dataUpdatedAt}
          onRetry={refresh}
        />
      ) : null}

      <AdminSection title="Filters">
        <AdminCard title="Search filters">
          <form
            className="grid gap-3 sm:grid-cols-2 xl:flex xl:flex-wrap xl:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              applyFilters();
            }}
          >
            <fieldset className="min-w-0 sm:col-span-2 xl:w-80">
              <legend className="mb-1.5 text-xs font-medium text-muted-foreground">
                Time range
              </legend>
              <DateTimeRangePicker
                aria-label="Time range"
                className="h-11 sm:h-7"
                onChange={(range) =>
                  setDraft((current) => ({
                    ...current,
                    from: range?.from?.toISOString(),
                    to: range?.to?.toISOString(),
                  }))
                }
                placeholder="Select time range"
                value={draftRange(draft)}
              />
            </fieldset>
            <div className="min-w-0 xl:w-44">
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Source
              </span>
              <Select
                value={draft.source ?? 'all'}
                onValueChange={(value) =>
                  setDraftField('source', value === 'all' ? undefined : value)
                }
              >
                <SelectTrigger aria-label="Source" className="min-h-11 w-full sm:min-h-7">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All sources</SelectItem>
                  {SOURCES.map((source) => (
                    <SelectItem key={source.id} value={source.id}>
                      {source.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 xl:w-52">
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Action
              </span>
              <Select
                value={draft.action ?? 'all'}
                onValueChange={(value) =>
                  setDraftField('action', value === 'all' ? undefined : value)
                }
              >
                <SelectTrigger aria-label="Action" className="min-h-11 w-full sm:min-h-7">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All actions</SelectItem>
                  {(actions.data?.actions ?? [])
                    .filter((entry) => !draft.source || entry.source === draft.source)
                    .map((entry) => (
                      <SelectItem key={`${entry.source}:${entry.action}`} value={entry.action}>
                        {entry.action}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 xl:w-36">
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                Outcome
              </span>
              <Select
                value={draft.outcome ?? 'all'}
                onValueChange={(value) =>
                  setDraftField('outcome', value === 'all' ? undefined : value)
                }
              >
                <SelectTrigger aria-label="Outcome" className="min-h-11 w-full sm:min-h-7">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All outcomes</SelectItem>
                  <SelectItem value="succeeded">Succeeded</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 xl:w-52">
              <Label
                className="mb-1.5 block text-xs font-medium text-muted-foreground"
                htmlFor="audit-actor"
              >
                Actor
              </Label>
              <Input
                className="h-11 sm:h-7"
                id="audit-actor"
                autoComplete="off"
                placeholder="Exact account reference"
                value={draft.actor ?? ''}
                onChange={(event) => setDraftField('actor', event.target.value.trim())}
              />
            </div>
            <div className="min-w-0 xl:w-52">
              <Label
                className="mb-1.5 block text-xs font-medium text-muted-foreground"
                htmlFor="audit-correlation"
              >
                Correlation reference
              </Label>
              <Input
                className="h-11 sm:h-7"
                id="audit-correlation"
                autoComplete="off"
                placeholder="Correlation or session reference"
                value={draft.correlationId ?? ''}
                onChange={(event) => setDraftField('correlationId', event.target.value.trim())}
              />
            </div>
            <div className="flex flex-wrap items-end gap-2 sm:col-span-2 xl:col-span-auto xl:ml-auto">
              <Button className="h-11 sm:h-7" type="submit">
                Apply filters
              </Button>
              <Button
                className="h-11 sm:h-7"
                type="button"
                variant="ghost"
                onClick={clearFilters}
              >
                Clear
              </Button>
              {canAct ? (
                <Button
                  className="h-11 sm:h-7"
                  type="button"
                  variant="outline"
                  onClick={() => setSaveOpen(true)}
                >
                  <Save aria-hidden="true" />
                  Save view
                </Button>
              ) : null}
            </div>
          </form>
        </AdminCard>
        {views.data && views.data.views.length > 0 ? (
          <AdminCard title="Saved views" description="Your saved filter sets.">
            <ul className="flex flex-wrap gap-2" aria-label="Saved views">
              {views.data.views.map((view) => (
                <li key={view.id} className="flex items-center gap-1">
                  <Button
                    variant="secondary"
                    onClick={() => applyView(view.filters)}
                    type="button"
                  >
                    {view.name}
                  </Button>
                  {canAct ? (
                    <Button
                      aria-label={`Delete saved view ${view.name}`}
                      size="icon"
                      type="button"
                      variant="ghost"
                      onClick={() => void removeView(view.id)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </AdminCard>
        ) : null}
      </AdminSection>

      <AdminSection title="Events">
        {events.isPending && !events.data ? (
          <div className="space-y-2" role="status">
            <span className="sr-only">Loading audit events</span>
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : null}
        {events.isError && !events.data ? (
          <AdminCard title="Audit events unavailable">
            {errorView(events.error, refresh)}
          </AdminCard>
        ) : null}
        {events.data ? (
          (events.data.pages.flatMap((page) => page.events) ?? []).length === 0 ? (
            <AdminCard title="No audit events">
              <p className="text-sm text-muted-foreground">
                No events match the current filters.
              </p>
            </AdminCard>
          ) : (
            <ul className="space-y-2" aria-label="Audit events">
              {events.data.pages.flatMap((page) =>
                page.events.map((event) => (
                  <li key={event.ref}>
                    <Link
                      className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-sm"
                      to={`/audit/${encodeURIComponent(event.ref)}`}
                    >
                      <Badge variant="neutral">{event.source}</Badge>
                      <span className="font-medium">{event.action}</span>
                      <Badge variant={statusVariant(event.outcome)}>{event.outcome}</Badge>
                      <span className="max-w-40 truncate font-mono text-xs text-muted-foreground">
                        {event.actor}
                      </span>
                      <span className="ml-auto text-muted-foreground">
                        <ActivityTimestamp value={event.occurredAt} />
                      </span>
                    </Link>
                  </li>
                )),
              )}
            </ul>
          )
        ) : null}
        {events.hasNextPage ? (
          <Button
            className="mt-3"
            disabled={events.isFetchingNextPage}
            variant="outline"
            onClick={() => void events.fetchNextPage()}
          >
            {events.isFetchingNextPage ? 'Loading…' : 'Load more events'}
          </Button>
        ) : null}
      </AdminSection>

      <AlertDialog open={saveOpen} onOpenChange={setSaveOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save current filters</AlertDialogTitle>
            <AlertDialogDescription>
              The saved view stores the applied filters, visible only to you.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="audit-view-name">View name</Label>
            <Input
              id="audit-view-name"
              autoComplete="off"
              maxLength={80}
              value={viewName}
              onChange={(event) => setViewName(event.target.value)}
            />
            {saveError ? (
              <p className="text-sm text-destructive" role="alert">
                {saveError}
              </p>
            ) : null}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
            <Button disabled={!viewName.trim()} onClick={() => void saveView()} type="button">
              Save view
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <GovernanceActionDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        title="Export audit events"
        description="Downloads the current filter results as CSV. A bounded time range and a reason are required. The export itself is recorded in the audit feed."
        actionLabel="Export events"
        pendingLabel="Exporting…"
        requiredPermission={AUDIT_ACT_PERMISSION}
        scopeItems={[
          { label: 'From', value: applied.from ?? 'Not set', mono: true },
          { label: 'To', value: applied.to ?? 'Not set', mono: true },
          {
            label: 'Filters',
            value:
              [
                applied.source ? `source ${applied.source}` : null,
                applied.action ? `action ${applied.action}` : null,
                applied.actor ? `actor ${applied.actor}` : null,
                applied.outcome ? `outcome ${applied.outcome}` : null,
                applied.correlationId ? `correlation ${applied.correlationId}` : null,
              ]
                .filter(Boolean)
                .join('; ') || 'None',
          },
          { label: 'Limit', value: 'Up to 1,000 rows' },
        ]}
        outcome={exportOutcome}
        isSubmitting={exportMutation.isPending}
        confirmDisabled={!exportReady}
        onConfirm={() => {
          exportMutation.mutate(
            {
              filters: { ...applied, from: applied.from!, to: applied.to! },
              reason: exportReason.trim(),
              confirmed: true,
            },
            {
              onSuccess: (data) => downloadAuditCsv(data.exportReference, data.csv),
            },
          );
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="audit-export-reason">Reason</Label>
          <Input
            id="audit-export-reason"
            autoComplete="off"
            maxLength={400}
            placeholder="Why is this export needed"
            value={exportReason}
            onChange={(event) => setExportReason(event.target.value)}
          />
        </div>
      </GovernanceActionDialog>
    </AdminPage>
  );
}
