-- Physical in-store sales are inventory movements, not marketplace orders.
-- Movement rows carry client retry identity, channel, direct variant evidence,
-- and one-to-one compensating reversal linkage while remaining append-only
-- at the application boundary.
ALTER TABLE "stock_movements" ADD COLUMN "catalog_variant_id" TEXT;
ALTER TABLE "stock_movements" ADD COLUMN "operation_id" TEXT;
ALTER TABLE "stock_movements" ADD COLUMN "request_fingerprint" TEXT;
ALTER TABLE "stock_movements" ADD COLUMN "channel" TEXT;
ALTER TABLE "stock_movements" ADD COLUMN "reversal_of_movement_id" TEXT;

ALTER TABLE "stock_movements"
DROP CONSTRAINT "stock_movements_reason_code_check";

ALTER TABLE "stock_movements"
ADD CONSTRAINT "stock_movements_reason_code_check"
CHECK (
  "reason_code" IS NULL
  OR "reason_code" IN (
    'opening',
    'restock',
    'correction',
    'damage',
    'shrinkage',
    'return',
    'physical_sale',
    'physical_sale_reversal'
  )
);

ALTER TABLE "stock_movements"
ADD CONSTRAINT "stock_movements_channel_check"
CHECK ("channel" IS NULL OR "channel" IN ('walk_in'));

CREATE UNIQUE INDEX "stock_movements_operation_id_key" ON "stock_movements"("operation_id");
CREATE UNIQUE INDEX "stock_movements_reversal_of_movement_id_key" ON "stock_movements"("reversal_of_movement_id");
CREATE INDEX "stock_movements_tenant_id_catalog_variant_id_created_at_idx" ON "stock_movements"("tenant_id", "catalog_variant_id", "created_at");

ALTER TABLE "stock_movements"
ADD CONSTRAINT "stock_movements_reversal_of_movement_id_fkey"
FOREIGN KEY ("reversal_of_movement_id") REFERENCES "stock_movements"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- Physical count evidence is separate from software mutation timestamps and
-- never changes inventory quantity authority by itself.
CREATE TABLE "inventory_stock_counts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "inventory_id" TEXT NOT NULL,
    "catalog_variant_id" TEXT NOT NULL,
    "operation_id" TEXT NOT NULL,
    "request_fingerprint" TEXT NOT NULL,
    "counted_quantity" INTEGER NOT NULL,
    "system_on_hand_quantity" INTEGER NOT NULL,
    "system_reserved_quantity" INTEGER NOT NULL,
    "system_allocated_quantity" INTEGER NOT NULL,
    "discrepancy" INTEGER NOT NULL,
    "committed_shortfall" INTEGER NOT NULL,
    "notes" TEXT,
    "counted_by_account_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_stock_counts_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "inventory_stock_counts"
ADD CONSTRAINT "inventory_stock_counts_quantities_check"
CHECK (
  "counted_quantity" >= 0
  AND "system_on_hand_quantity" >= 0
  AND "system_reserved_quantity" >= 0
  AND "system_allocated_quantity" >= 0
  AND "committed_shortfall" >= 0
);

CREATE UNIQUE INDEX "inventory_stock_counts_tenant_id_operation_id_key"
ON "inventory_stock_counts"("tenant_id", "operation_id");
CREATE INDEX "inventory_stock_counts_tenant_id_catalog_variant_id_created_at_idx"
ON "inventory_stock_counts"("tenant_id", "catalog_variant_id", "created_at");
CREATE INDEX "inventory_stock_counts_tenant_id_inventory_id_created_at_idx"
ON "inventory_stock_counts"("tenant_id", "inventory_id", "created_at");

ALTER TABLE "inventory_stock_counts"
ADD CONSTRAINT "inventory_stock_counts_inventory_id_fkey"
FOREIGN KEY ("inventory_id") REFERENCES "inventory_items"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
