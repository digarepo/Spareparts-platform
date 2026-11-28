-- AlterTable
ALTER TABLE "fulfillments" DROP CONSTRAINT "fulfillments_status_closed_set";
ALTER TABLE "fulfillments"
  ADD CONSTRAINT "fulfillments_status_closed_set" CHECK ("status" IN ('created', 'processing', 'packed', 'ready_for_pickup', 'dispatched', 'completed', 'cancelled')),
  ADD CONSTRAINT "fulfillments_method_closed_set" CHECK ("fulfillment_method" IN ('carrier_delivery', 'in_store_pickup'));

ALTER TABLE "fulfillment_status_history" DROP CONSTRAINT "fulfillment_status_history_from_status_closed_set";
ALTER TABLE "fulfillment_status_history"
  ADD CONSTRAINT "fulfillment_status_history_from_status_closed_set" CHECK ("from_status" IS NULL OR "from_status" IN ('created', 'processing', 'packed', 'ready_for_pickup', 'dispatched', 'completed', 'cancelled'));

ALTER TABLE "fulfillment_status_history" DROP CONSTRAINT "fulfillment_status_history_to_status_closed_set";
ALTER TABLE "fulfillment_status_history"
  ADD CONSTRAINT "fulfillment_status_history_to_status_closed_set" CHECK ("to_status" IN ('created', 'processing', 'packed', 'ready_for_pickup', 'dispatched', 'completed', 'cancelled'));
