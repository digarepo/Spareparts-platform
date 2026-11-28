-- Public read policy for published products
DROP POLICY IF EXISTS "public_read_published_products" ON "Product";
CREATE POLICY "public_read_published_products" ON "Product"
  FOR SELECT
  USING (
    status = 'published' AND
    app.current_actor_kind() = 'public'
  );

-- Public read for taxonomy (for navigation)
DROP POLICY IF EXISTS "public_read_taxonomy_navigation" ON "Taxonomy";
CREATE POLICY "public_read_taxonomy_navigation" ON "Taxonomy"
  FOR SELECT
  USING (
    app.current_actor_kind() IN ('public', 'tenant')
  );

-- Public read for product-taxonomy associations of published products
DROP POLICY IF EXISTS "public_read_published_product_taxonomy" ON "ProductTaxonomy";
CREATE POLICY "public_read_published_product_taxonomy" ON "ProductTaxonomy"
  FOR SELECT
  USING (
    app.current_actor_kind() = 'public' AND
    EXISTS (
      SELECT 1 FROM "Product"
      WHERE "Product".id = "ProductTaxonomy"."productId"
      AND "Product".status = 'published'
    )
  );
