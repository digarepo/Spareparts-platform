-- Public read for active media assets (Domain G2 §4.4).
-- Published catalog media is public; unguessable object keys are the read
-- capability, mirroring the public-read posture for published products.
DROP POLICY IF EXISTS "public_read_active_media_assets" ON "media_assets";
CREATE POLICY "public_read_active_media_assets" ON "media_assets"
  FOR SELECT
  USING (
    status = 'active' AND
    app.current_actor_kind() = 'public'
  );
