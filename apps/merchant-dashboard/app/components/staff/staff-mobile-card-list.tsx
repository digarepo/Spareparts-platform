/**
 * Mobile staff directory card list.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/staff` below the desktop table
 *   breakpoint.
 * - **Authority:** tenant staff list contract facts only; credentials are
 *   never rendered.
 * - **Invariants:** rows lead with the staff member's identity, where the
 *   authorized sign-in email is the fallback for a missing name; roles use
 *   human names without machine codes; internal identifiers stay out of the
 *   primary view.
 */

import { Link } from 'react-router';

import { ChevronRight, SearchX, UsersRound } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';

import { formatStatusLabel, statusVariant } from '../../lib/status';
import type { MerchantStaffListItem, MerchantStaffListResponse } from '../../lib/staff';

export interface StaffMobileCardListProps {
  /** Staff page data. */
  data: MerchantStaffListResponse | undefined;
  /** Whether the first page is loading. */
  isPending: boolean;
  /** Whether the query errored. */
  isError: boolean;
  /** Whether any filter is active. */
  hasActiveFilters: boolean;
  /** Retry handler for error recovery. */
  onRetry: () => void;
}

function StaffMobileCard({ member }: { member: MerchantStaffListItem }) {
  const identity = member.displayName ?? member.email;
  return (
    <li>
      <Link
        to={`/staff/${member.id}`}
        className="block rounded-xl border border-border bg-card p-4 outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-80"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 text-sm font-medium break-all text-foreground">{identity}</span>
          <Badge variant={statusVariant(member.status)} className="flex-none">
            {formatStatusLabel(member.status)}
          </Badge>
        </span>
        {member.displayName ? (
          <span className="mt-0.5 block text-xs break-all text-muted-foreground">
            {member.email}
          </span>
        ) : null}
        {member.roles.length > 0 ? (
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            {member.roles.map((role) => (
              <Badge key={role.code} variant="outline">
                {role.name}
              </Badge>
            ))}
          </span>
        ) : (
          <span className="mt-1.5 block text-xs text-muted-foreground">No roles assigned</span>
        )}
        <span className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Last sign-in: <ActivityTimestamp value={member.lastLoginAt} />
          </span>
          <ChevronRight aria-hidden="true" className="size-4" />
        </span>
      </Link>
    </li>
  );
}

/**
 * Renders the mobile staff card list with honest operational states.
 *
 * @param props - Component props.
 * @returns The card list, or the appropriate state presentation.
 */
export function StaffMobileCardList({
  data,
  isPending,
  isError,
  hasActiveFilters,
  onRetry,
}: StaffMobileCardListProps) {
  if (isPending) {
    return (
      <div className="flex flex-col gap-3" aria-label="Staff loading">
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
        <p className="text-sm font-medium">Staff could not be loaded</p>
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

  const members = data?.staff ?? [];
  if (members.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center">
        {hasActiveFilters ? (
          <SearchX aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        ) : (
          <UsersRound aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
        )}
        <p className="mt-2 text-sm font-medium">
          {hasActiveFilters ? 'No staff match these filters' : 'No staff yet'}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {hasActiveFilters
            ? 'Try a different search or reset the filters.'
            : 'Invite staff to share the work of running your store.'}
        </p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {members.map((member) => (
        <StaffMobileCard key={member.id} member={member} />
      ))}
    </ul>
  );
}
