-- Carts are mutable intent: at most one ACTIVE cart per customer and
-- tenant. Conversion is terminal for the row, which remains as the
-- order's lineage artifact. The previous blanket unique constraint made
-- repeat purchases impossible (the converted row occupied the slot
-- forever) and surfaced concurrent cart synchronization as unhandled
-- unique violations. Uniqueness now applies to active carts only;
-- historical rows no longer block new purchase intent.
DROP INDEX "carts_customer_id_tenant_id_key";

CREATE UNIQUE INDEX "carts_customer_tenant_active_unique"
  ON "carts"("customer_id", "tenant_id")
  WHERE "status" = 'active';
