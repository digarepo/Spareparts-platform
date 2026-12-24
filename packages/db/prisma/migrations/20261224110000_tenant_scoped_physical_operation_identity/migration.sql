-- Operation retry identity is tenant evidence, not a cross-tenant namespace.
-- Nullable physical-operation fields remain usable by ordinary nonphysical
-- movements because PostgreSQL unique constraints do not treat NULL values as
-- duplicates.
DROP INDEX IF EXISTS "stock_movements_operation_id_key";
CREATE UNIQUE INDEX "stock_movements_tenant_id_operation_id_key"
ON "stock_movements"("tenant_id", "operation_id");
