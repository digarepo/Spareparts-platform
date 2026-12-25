-- Prisma's generated identifier for this index is limited to PostgreSQL's
-- 63-byte identifier maximum. The initial physical-inventory migration used a
-- longer explicit name, which PostgreSQL silently truncated. Rename that
-- truncated index so the database matches the Prisma schema identifier.
ALTER INDEX IF EXISTS "inventory_stock_counts_tenant_id_catalog_variant_id_created_at_"
RENAME TO "inventory_stock_counts_tenant_id_catalog_variant_id_created_idx";
