import { StatusPill } from '../../../shared/components/status-pill';

/**
 * Order status pill (STOREUI12-035).
 *
 * @remarks
 * - **Scope:** account order surfaces.
 * - **Invariants:** renders the order's declared status label only —
 *   payment attempts never modify what this shows.
 */
export function OrderStatusPill({ status }: { status: string }) {
  return <StatusPill status={status} />;
}
