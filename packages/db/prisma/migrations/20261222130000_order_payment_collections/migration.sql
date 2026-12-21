-- Additive: merchant cash collection records for cash-on-delivery order
-- obligations. Money is integer minor units; expected amount is the
-- server-authoritative order total snapshot. At most one active 'recorded'
-- collection exists per order — the partial unique index makes duplicate
-- collection structurally impossible while preserving reversal history.
CREATE TABLE "order_payment_collections" (
  "id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "customer_id" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "expected_amount_minor" BIGINT NOT NULL,
  "collected_amount_minor" BIGINT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'recorded',
  "collected_at" TIMESTAMP(3) NOT NULL,
  "receipt_reference" TEXT,
  "recorded_by_account_id" TEXT,
  "actor_type" TEXT NOT NULL DEFAULT 'tenant',
  "reason" TEXT,
  "reversed_at" TIMESTAMP(3),
  "reversed_by_account_id" TEXT,
  "reversal_reason" TEXT,
  "correlation_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "order_payment_collections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "order_payment_collections_status_valid"
    CHECK ("status" IN ('recorded', 'reversed')),
  CONSTRAINT "order_payment_collections_amounts_positive"
    CHECK ("expected_amount_minor" > 0 AND "collected_amount_minor" > 0),
  CONSTRAINT "order_payment_collections_full_collection"
    CHECK ("expected_amount_minor" = "collected_amount_minor")
);

ALTER TABLE "order_payment_collections"
  ADD CONSTRAINT "order_payment_collections_order_id_fkey"
  FOREIGN KEY ("order_id") REFERENCES "orders"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "order_payment_collections_order_id_idx"
  ON "order_payment_collections"("order_id");
CREATE INDEX "order_payment_collections_tenant_id_status_idx"
  ON "order_payment_collections"("tenant_id", "status");
CREATE INDEX "order_payment_collections_tenant_id_collected_at_idx"
  ON "order_payment_collections"("tenant_id", "collected_at");
CREATE INDEX "order_payment_collections_customer_id_idx"
  ON "order_payment_collections"("customer_id");

-- Exactly one active recorded collection per order obligation.
CREATE UNIQUE INDEX "order_payment_collections_active_unique"
  ON "order_payment_collections"("order_id") WHERE "status" = 'recorded';
