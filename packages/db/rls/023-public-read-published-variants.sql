-- Public read for variants of published products
-- Storefront product pages need variant details (sku, attributes) to
-- render purchasable options. Restricted to variants whose product is
-- published so drafts never leak.
DROP POLICY IF EXISTS "public_read_published_variants" ON "Variant";
CREATE POLICY "public_read_published_variants" ON "Variant"
  FOR SELECT
  USING (
    app.current_actor_kind() = 'public' AND
    EXISTS (
      SELECT 1 FROM "Product"
      WHERE "Product".id = "Variant"."productId"
      AND "Product".status = 'published'
    )
  );
