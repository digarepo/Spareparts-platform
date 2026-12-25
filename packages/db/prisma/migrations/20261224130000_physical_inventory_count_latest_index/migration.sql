-- Latest-count lookup is a per-page-variant operational projection. Include
-- the count identifier in the ordered index so a lateral newest-row lookup can
-- use one indexed row per variant instead of sorting append-only count history.
DROP INDEX IF EXISTS "inventory_stock_counts_tenant_id_catalog_variant_id_created_idx";
CREATE INDEX "inventory_stock_counts_tenant_variant_created_id_idx"
ON "inventory_stock_counts"("tenant_id", "catalog_variant_id", "created_at", "id");
