-- Additive: quantity-precise consumption tracking so partial shipment dispatch
-- can consume exactly the shipped quantity while the remainder stays allocated.
-- Rows already fully consumed under the completion-time model are backfilled to
-- match; rows in flight keep consumed_quantity 0 and follow the dispatch-time
-- lifecycle from here. The check constraint makes negative or over-consumption
-- structurally impossible.
ALTER TABLE "inventory_allocations" ADD COLUMN "consumed_quantity" INTEGER NOT NULL DEFAULT 0;

UPDATE "inventory_allocations" SET "consumed_quantity" = "quantity" WHERE "consumed_at" IS NOT NULL;

ALTER TABLE "inventory_allocations"
  ADD CONSTRAINT "inventory_allocations_consumed_quantity_bounds"
  CHECK ("consumed_quantity" >= 0 AND "consumed_quantity" <= "quantity");
