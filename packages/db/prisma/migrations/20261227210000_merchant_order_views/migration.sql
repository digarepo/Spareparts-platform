-- Iteration-04 merchant order view evidence: per-staff, per-store record of
-- which orders a staff member has actually opened. Rows carry no business
-- state — they never advance the order version, emit order events, or change
-- operational status. One row per (order, account); last_viewed_at advances
-- on repeat authorized opens.

CREATE TABLE "merchant_order_views" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "first_viewed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_viewed_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "merchant_order_views_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "merchant_order_views_order_id_account_id_key" ON "merchant_order_views"("order_id", "account_id");
CREATE INDEX "merchant_order_views_tenant_id_account_id_idx" ON "merchant_order_views"("tenant_id", "account_id");

ALTER TABLE "merchant_order_views" ADD CONSTRAINT "merchant_order_views_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "merchant_order_views" ADD CONSTRAINT "merchant_order_views_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "merchant_order_views" ADD CONSTRAINT "merchant_order_views_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
