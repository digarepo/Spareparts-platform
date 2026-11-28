/**
 * Presents honest data-freshness metadata for administrative data sets.
 *
 * @remarks
 * - **Scope:** platform-admin operational metadata.
 * - **Authority:** caller-supplied query or backend timestamps only.
 * - **Invariants:** missing or invalid timestamps are shown as unavailable and are never guessed.
 */

import { formatAuditTimestamp, toAuditIsoTimestamp } from '../../lib/audit';
import { cn } from '@spareparts/ui/lib/utils';

/**
 * Properties for administrative data-freshness metadata.
 */
export interface AdminLastRefreshedProps {
  /** Timestamp at which the data set was last successfully refreshed. */
  readonly refreshedAt?: string | number | Date | null;
  /** Visible metadata label, normally `Last refreshed`. */
  readonly label?: string;
  /** Optional additional classes for the metadata container. */
  readonly className?: string;
}

/**
 * Renders a UTC last-refreshed timestamp or an explicit unavailable state.
 *
 * @param props - Component props.
 * @param props.refreshedAt - Timestamp at which the data set was last successfully refreshed.
 * @param props.label - Visible metadata label.
 * @param props.className - Optional additional classes for the metadata container.
 * @returns The data-freshness metadata element.
 *
 * @remarks
 * The timestamp is intentionally rendered in UTC using the same operational format as audit
 * attribution. Invalid or absent data does not produce a fabricated freshness claim.
 */
export function AdminLastRefreshed({
  refreshedAt,
  label = 'Last refreshed',
  className,
}: AdminLastRefreshedProps) {
  const formatted = formatAuditTimestamp(refreshedAt);
  const iso = toAuditIsoTimestamp(refreshedAt);

  return (
    <span
      data-slot="admin-last-refreshed"
      className={cn('inline-flex min-w-0 items-center gap-1.5', className)}
    >
      <span className="font-medium text-foreground">{label}:</span>
      {formatted && iso ? (
        <time dateTime={iso} className="break-words">
          {formatted}
        </time>
      ) : (
        <span>Not available</span>
      )}
    </span>
  );
}
