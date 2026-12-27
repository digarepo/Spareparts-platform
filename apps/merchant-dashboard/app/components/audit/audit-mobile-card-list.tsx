/**
 * Mobile tenant audit feed card list.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/audit` below the desktop table breakpoint.
 * - **Authority:** recorded audit facts only; machine keys, internal
 *   identifiers and correlation references stay out of the primary view and
 *   remain available in the authorized event detail.
 * - **Invariants:** rows lead with human action language, actor, result and
 *   time; unknown actions degrade to readable recorded keys, never invented
 *   descriptions.
 */

import { Link } from 'react-router';

import { ChevronRight, ScrollText, SearchX } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import type { TenantAuditEvent, TenantAuditListResponse } from '@spareparts/contracts/tenant';

import { formatStatusLabel } from '../../lib/status';
import { humanizeAuditAction } from '../../lib/audit/humanize';

export interface AuditMobileCardListProps {
  /** Audit page data. */
  data: TenantAuditListResponse | undefined;
  /** Whether the first page is loading. */
  isPending: boolean;
  /** Whether the query errored. */
  isError: boolean;
  /** Whether any filter is active. */
  hasActiveFilters: boolean;
  /** Retry handler for error recovery. */
  onRetry: () => void;
}

function outcomeVariant(outcome: string): 'success' | 'destructive' {
  return outcome === 'success' ? 'success' : 'destructive';
}

function AuditMobileCard({ event }: { event: TenantAuditEvent }) {
  return (
    <li>
      <Link
        to={`/audit/${encodeURIComponent(event.ref)}`}
        className="block rounded-xl border border-border bg-card p-4 outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="text-sm font-medium text-foreground">
            {humanizeAuditAction(event.source, event.action)}
          </span>
          <Badge variant={outcomeVariant(event.outcome)} className="flex-none">
            {formatStatusLabel(event.outcome)}
          </Badge>
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{event.actorDisplay ?? 'Staff account no longer available'}</span>
          <span aria-hidden="true">·</span>
          <ActivityTimestamp value={event.createdAt} />
        </span>
        {event.reason ? (
          <span className="mt-1.5 block text-xs text-muted-foreground">{event.reason}</span>
        ) : null}
        {event.failureReason ? (
          <span className="mt-2 block rounded-lg bg-destructive/10 px-3 py-2 text-xs text-foreground">
            {event.failureReason}
          </span>
        ) : null}
        <span className="mt-2 flex justify-end">
          <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </span>
      </Link>
    </li>
  );
}

/**
 * Renders the mobile audit card list with honest operational states.
 *
 * @param props - Component props.
 * @returns The card list, or the appropriate state presentation.
 */
export function AuditMobileCardList({
  data,
  isPending,
  isError,
  hasActiveFilters,
  onRetry,
}: AuditMobileCardListProps) {
  if (isPending) {
    return (
      <div className="flex flex-col gap-3" aria-label="Activity loading">
        {[0, 1].map((index) => (
          <div
            key={index}
            className="h-20 animate-pulse rounded-xl border border-border bg-muted/40"
          />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center" role="alert">
        <p className="text-sm font-medium">Activity could not be loaded</p>
        <p className="mt-1 text-sm text-muted-foreground">Check your connection and try again.</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 min-h-11 w-full rounded-lg bg-primary text-sm font-semibold text-primary-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
        >
          Try again
        </button>
      </div>
    );
  }

  const events = data?.events ?? [];
  if (events.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center">
        {hasActiveFilters ? (
          <SearchX aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        ) : (
          <ScrollText aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        )}
        <p className="mt-2 text-sm font-medium">
          {hasActiveFilters ? 'No activity matches these filters' : 'No activity yet'}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {hasActiveFilters
            ? 'Try a different filter or time range.'
            : 'Actions in your store are recorded here as they happen.'}
        </p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {events.map((event) => (
        <AuditMobileCard key={event.ref} event={event} />
      ))}
    </ul>
  );
}
