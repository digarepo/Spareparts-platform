-- Additive: distinguishes consumed allocations (permanent stock outflow at
-- fulfillment completion) from reversed ones (compensating cancellation).
ALTER TABLE "inventory_allocations" ADD COLUMN "consumed_at" TIMESTAMP(3);
