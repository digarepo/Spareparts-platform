-- Database-enforced inventory quantity invariants required by Domain K/L.
ALTER TABLE "inventory_items"
ADD CONSTRAINT "inventory_items_nonnegative_quantities_check"
CHECK (
  "on_hand_quantity" >= 0
  AND "reserved_quantity" >= 0
  AND "allocated_quantity" >= 0
);

ALTER TABLE "inventory_items"
ADD CONSTRAINT "inventory_items_no_oversubscription_check"
CHECK ("reserved_quantity" + "allocated_quantity" <= "on_hand_quantity");

ALTER TABLE "inventory_reservations"
ADD CONSTRAINT "inventory_reservations_quantity_positive_check"
CHECK ("quantity" > 0);

ALTER TABLE "inventory_allocations"
ADD CONSTRAINT "inventory_allocations_quantity_positive_check"
CHECK ("quantity" > 0);

ALTER TABLE "stock_movements"
ADD CONSTRAINT "stock_movements_quantity_positive_check"
CHECK ("quantity" > 0);
