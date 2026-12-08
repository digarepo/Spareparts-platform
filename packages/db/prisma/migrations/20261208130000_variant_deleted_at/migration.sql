-- Variant soft delete: the /variants/:id/soft endpoint already writes
-- deleted_at, but the column was never added. Deleted variants keep their
-- SKU reservation and order history; discovery reads filter them out.
ALTER TABLE "Variant" ADD COLUMN "deleted_at" TIMESTAMP(3);
