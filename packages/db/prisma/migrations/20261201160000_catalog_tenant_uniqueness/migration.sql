-- Enforce tenant-scoped catalog identity at the database boundary.
-- Service-level prechecks remain useful for friendly errors, but uniqueness
-- must not depend on application serialization under concurrent writes.
CREATE UNIQUE INDEX "Product_tenantId_slug_key" ON "Product"("tenantId", "slug");
CREATE UNIQUE INDEX "Variant_tenantId_sku_key" ON "Variant"("tenantId", "sku");
