import type { ReactNode } from 'react';

/**
 * Renders one metadata definition item inside detail-card grids.
 *
 * @param props - Component props.
 * @param props.label - Metadata term.
 * @param props.value - Detail value; identifiers should use `CopyableId` or mono styling.
 * @returns A metadata definition item matching the platform detail-page standard.
 *
 * @remarks Presentation-only; layout is owned by the surrounding `dl` grid.
 */
export function DetailItem({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xs font-medium break-words">{value}</dd>
    </div>
  );
}
