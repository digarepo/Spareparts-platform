/**
 * Shared order fulfillment badge reconciling the rollup with terminal-state
 * evidence.
 *
 * @remarks
 * A shipped or completed order with zero live fulfillment records must not
 * read as merely "not started": the delivery evidence is absent, which is a
 * materially different operational fact and is labelled as such.
 */

import { Badge } from '@spareparts/ui/components/ui/badge';

import { formatStatusLabel, statusVariant } from '../../lib/status';

/**
 * Renders the fulfillment rollup, or the missing-evidence label for terminal
 * orders that have no delivery record.
 *
 * @param props - Component props.
 * @param props.orderStatus - The order lifecycle status.
 * @param props.fulfillmentStatus - The server-computed rollup.
 * @param props.liveFulfillmentCount - Non-cancelled fulfillment record count.
 * @returns The badge element.
 */
export function OrderFulfillmentBadge({
  orderStatus,
  fulfillmentStatus,
  liveFulfillmentCount,
}: {
  orderStatus: string;
  fulfillmentStatus: string;
  liveFulfillmentCount: number;
}) {
  const missingEvidence =
    (orderStatus === 'completed' || orderStatus === 'shipped') && liveFulfillmentCount === 0;
  // A cancelled order with no live fulfillment records reads coherently as
  // "none" rather than "not started", which implies pending work that the
  // cancellation already ended.
  const cancelledWithoutWork = orderStatus === 'cancelled' && liveFulfillmentCount === 0;
  return (
    <Badge variant={missingEvidence ? 'warning' : cancelledWithoutWork ? 'neutral' : statusVariant(fulfillmentStatus)}>
      {missingEvidence
        ? 'No delivery record'
        : cancelledWithoutWork
          ? 'No fulfillment'
          : formatStatusLabel(fulfillmentStatus)}
    </Badge>
  );
}
