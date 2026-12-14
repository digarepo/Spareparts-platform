-- Public read for product-media associations of active assets (Domain G2 §4.4).
-- The association between a published-catalog product and its active media is
-- public information: the unguessable object key is already the read
-- capability, and this policy never exposes pending or deleted assets.
DROP POLICY IF EXISTS "public_read_active_product_media" ON "product_media";
CREATE POLICY "public_read_active_product_media" ON "product_media"
  FOR SELECT
  USING (
    app.current_actor_kind() = 'public' AND
    EXISTS (
      SELECT 1 FROM "media_assets" asset
      WHERE asset.id = "product_media"."media_asset_id"
        AND asset.status = 'active'
        AND asset.deleted_at IS NULL
    )
  );
