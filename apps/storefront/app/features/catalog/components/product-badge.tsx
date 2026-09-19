/**
 * Product badge (STOREUI12-030).
 *
 * @remarks
 * - **Scope:** catalog listing surfaces.
 * - **Invariants:** badges reflect product truth only (status, recency);
 *   they never imply stock or price guarantees.
 */
export function ProductBadge({
  kind,
}: {
  kind: 'new' | 'sale' | 'unavailable';
}) {
  const styles = {
    new: 'bg-info/15 text-info border-info/30',
    sale: 'bg-success/15 text-success border-success/30',
    unavailable: 'bg-muted text-muted-foreground border-border',
  }[kind];
  const label = { new: 'New', sale: 'Sale', unavailable: 'Unavailable' }[kind];
  return (
    <span
      className={`inline-flex h-5 items-center rounded-full border px-2 text-[0.625rem] font-medium uppercase tracking-wide ${styles}`}
    >
      {label}
    </span>
  );
}
