-- staff_invitation_tokens holds SHA-256 hashes of bearer invitation links
-- issued by staff governance. Application flow: invite creates a row inside
-- the platform RLS transaction; the pre-auth accept boundary resolves and
-- consumes it by hash. No DELETE for the app role: rows are consumed via
-- used_at and expire naturally.
GRANT SELECT, INSERT, UPDATE ON "staff_invitation_tokens" TO spareparts_app;
