-- Additive: append-only physical return receipts for goods on failed
-- shipments. A failed shipment records only the transport outcome; consumed
-- stock stays consumed while goods remain in carrier custody. Each return row
-- is the explicit declaration that units physically came back (restocked) or
-- are confirmed gone (damaged, lost). The disposition check keeps writeoff and
-- restock outcomes structurally distinct.
CREATE TABLE "shipment_item_returns" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "shipment_item_id" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "disposition" TEXT NOT NULL,
  "actor_id" TEXT,
  "actor_type" TEXT NOT NULL DEFAULT 'tenant',
  "reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "shipment_item_returns_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shipment_item_returns_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "shipment_item_returns_disposition_valid"
    CHECK ("disposition" IN ('restocked', 'damaged', 'lost'))
);

ALTER TABLE "shipment_item_returns"
  ADD CONSTRAINT "shipment_item_returns_shipment_item_id_fkey"
  FOREIGN KEY ("shipment_item_id") REFERENCES "shipment_items"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "shipment_item_returns_tenant_id_shipment_item_id_idx"
  ON "shipment_item_returns"("tenant_id", "shipment_item_id");
CREATE INDEX "shipment_item_returns_shipment_item_id_idx"
  ON "shipment_item_returns"("shipment_item_id");
CREATE INDEX "shipment_item_returns_tenant_id_created_at_idx"
  ON "shipment_item_returns"("tenant_id", "created_at");
