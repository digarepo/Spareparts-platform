-- Platform actors may revoke platform-scope staff sessions during governed
-- staff lifecycle actions. The UPDATE grant already exists on spareparts_app;
-- this policy restricts row visibility to platform-scope sessions only.
DROP POLICY IF EXISTS session_platform_revoke ON "Session";
CREATE POLICY session_platform_revoke ON "Session"
FOR UPDATE
TO spareparts_app
USING (app.current_actor_kind() = 'platform' AND "scopeCode" = 'platform')
WITH CHECK (app.current_actor_kind() = 'platform' AND "scopeCode" = 'platform');
