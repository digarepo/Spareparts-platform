-- RLS-102: Merchant notification channels (P04)
--
-- Access patterns:
--   - push subscriptions are recipient-owned device credentials. Tenant
--     actors read and remove only their own rows. Enrollment (including
--     shared-device endpoint reassignment) goes through a bootstrap-owned
--     security-definer function because a browser admits one subscription
--     per origin and the current device user legitimately supersedes the
--     previous account. Endpoint URLs are bearer capabilities already, and
--     payload encryption keys are rotated on reassignment, so reassignment
--     grants no capability beyond device control the caller already has.
--   - preferences are recipient-owned personal rows. Operational alerts
--     have no off switch; preferences govern interruption channels only.
--   - operating hours are tenant-scoped business data. The API layer
--     requires act:settings; RLS enforces the tenant boundary.
--   - the internal system actor reads subscriptions, preferences, and hours
--     for worker execution and writes worker-side invalidation evidence.
--   - platform actors receive NO raw access to subscriptions, preferences,
--     or phone data. Operational visibility stays on the channel-agnostic
--     delivery rows from RLS-101.

BEGIN;

ALTER TABLE merchant_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_push_subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE merchant_notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_notification_preferences FORCE ROW LEVEL SECURITY;
ALTER TABLE tenant_operating_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_operating_hours FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON merchant_push_subscriptions TO spareparts_app;
GRANT SELECT, INSERT, UPDATE ON merchant_notification_preferences TO spareparts_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_operating_hours TO spareparts_app;

-- push subscription policies
DROP POLICY IF EXISTS merchant_push_subscriptions_owner_select ON merchant_push_subscriptions;
CREATE POLICY merchant_push_subscriptions_owner_select ON merchant_push_subscriptions
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_push_subscriptions_owner_delete ON merchant_push_subscriptions;
CREATE POLICY merchant_push_subscriptions_owner_delete ON merchant_push_subscriptions
FOR DELETE
USING (
  app.current_actor_kind() = 'tenant'
  AND account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_push_subscriptions_owner_update ON merchant_push_subscriptions;
CREATE POLICY merchant_push_subscriptions_owner_update ON merchant_push_subscriptions
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND account_id = nullif(current_setting('app.account_id', true), '')
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_push_subscriptions_system_all ON merchant_push_subscriptions;
CREATE POLICY merchant_push_subscriptions_system_all ON merchant_push_subscriptions
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- Owner mutation is narrow by trigger: a tenant actor may update only the
-- device label and disable/re-enable state of their own row. Keys, endpoints,
-- and account ownership never move through the owner path; ownership change
-- is exclusively the enrollment function's reassignment.
CREATE OR REPLACE FUNCTION app.guard_push_subscription_owner_update() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- The bootstrap-owned enrollment function legitimately reassigns endpoint
  -- ownership on shared devices. It is the only bootstrap write path.
  IF current_user = 'spareparts_bootstrap' THEN
    RETURN NEW;
  END IF;
  IF app.current_actor_kind() IS DISTINCT FROM 'tenant' THEN
    RETURN NEW;
  END IF;
  IF NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.endpoint IS DISTINCT FROM OLD.endpoint
     OR NEW.p256dh_key IS DISTINCT FROM OLD.p256dh_key
     OR NEW.auth_key IS DISTINCT FROM OLD.auth_key THEN
    RAISE EXCEPTION 'push subscription ownership, endpoint, and keys are immutable for tenant actors';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS push_subscriptions_owner_update_guard ON merchant_push_subscriptions;
CREATE TRIGGER push_subscriptions_owner_update_guard
BEFORE UPDATE ON merchant_push_subscriptions
FOR EACH ROW EXECUTE FUNCTION app.guard_push_subscription_owner_update();

-- Bootstrap-owned enrollment: inserts or reassigns exactly one row keyed by
-- endpoint, always ending owned by the calling tenant account. Callable only
-- by an active tenant actor; the function never reads or returns secrets.
DROP FUNCTION IF EXISTS app.enroll_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) CASCADE;
CREATE FUNCTION app.enroll_push_subscription(
  p_id TEXT,
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth TEXT,
  p_device_label TEXT,
  p_expiration_time TIMESTAMPTZ
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_account TEXT := nullif(current_setting('app.account_id', true), '');
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'tenant' OR v_account IS NULL THEN
    RAISE EXCEPTION 'push subscription enrollment requires an active tenant actor';
  END IF;
  IF p_endpoint IS NULL OR char_length(p_endpoint) < 16 OR char_length(p_endpoint) > 2000
     OR p_endpoint NOT LIKE 'https://%' THEN
    RAISE EXCEPTION 'invalid push endpoint shape';
  END IF;
  IF p_p256dh IS NULL OR char_length(p_p256dh) < 16 OR char_length(p_p256dh) > 512
     OR p_auth IS NULL OR char_length(p_auth) < 8 OR char_length(p_auth) > 512 THEN
    RAISE EXCEPTION 'invalid push key shape';
  END IF;

  INSERT INTO merchant_push_subscriptions (
    id, account_id, endpoint, p256dh_key, auth_key, device_label,
    expiration_time, disabled_at, disable_reason, last_used_at, created_at, updated_at
  ) VALUES (
    p_id, v_account, p_endpoint, p_p256dh, p_auth, left(coalesce(p_device_label, ''), 120),
    p_expiration_time, NULL, NULL, NULL, NOW(), NOW()
  )
  ON CONFLICT (endpoint) DO UPDATE SET
    account_id = v_account,
    p256dh_key = EXCLUDED.p256dh_key,
    auth_key = EXCLUDED.auth_key,
    device_label = EXCLUDED.device_label,
    expiration_time = EXCLUDED.expiration_time,
    disabled_at = NULL,
    disable_reason = NULL,
    updated_at = NOW()
  RETURNING id INTO p_id;

  RETURN p_id;
END;
$$;

ALTER FUNCTION app.enroll_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) OWNER TO spareparts_bootstrap;
REVOKE ALL ON FUNCTION app.enroll_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.enroll_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ) TO spareparts_app;

-- The bootstrap-owned enrollment function executes with bootstrap table
-- privileges: row-level policy alone cannot substitute for table GRANTs.
GRANT SELECT, INSERT, UPDATE ON merchant_push_subscriptions TO spareparts_bootstrap;

-- The enrollment function runs as bootstrap and therefore needs row-level
-- visibility through the bootstrap policies pattern established in RLS-101.
-- merchant_push_subscriptions is a new table, so bootstrap visibility is
-- granted directly here.
DROP POLICY IF EXISTS merchant_push_subscriptions_bootstrap_enroll ON merchant_push_subscriptions;
CREATE POLICY merchant_push_subscriptions_bootstrap_enroll ON merchant_push_subscriptions
FOR ALL
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

-- preferences policies: strictly recipient-owned plus the worker's system actor
DROP POLICY IF EXISTS merchant_notification_preferences_owner_select ON merchant_notification_preferences;
CREATE POLICY merchant_notification_preferences_owner_select ON merchant_notification_preferences
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_notification_preferences_owner_insert ON merchant_notification_preferences;
CREATE POLICY merchant_notification_preferences_owner_insert ON merchant_notification_preferences
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_notification_preferences_owner_update ON merchant_notification_preferences;
CREATE POLICY merchant_notification_preferences_owner_update ON merchant_notification_preferences
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND account_id = nullif(current_setting('app.account_id', true), '')
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_notification_preferences_system_all ON merchant_notification_preferences;
CREATE POLICY merchant_notification_preferences_system_all ON merchant_notification_preferences
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- operating hours policies: tenant-boundary isolation; permission checks at API
DROP POLICY IF EXISTS tenant_operating_hours_tenant_select ON tenant_operating_hours;
CREATE POLICY tenant_operating_hours_tenant_select ON tenant_operating_hours
FOR SELECT
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS tenant_operating_hours_tenant_insert ON tenant_operating_hours;
CREATE POLICY tenant_operating_hours_tenant_insert ON tenant_operating_hours
FOR INSERT
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS tenant_operating_hours_tenant_update ON tenant_operating_hours;
CREATE POLICY tenant_operating_hours_tenant_update ON tenant_operating_hours
FOR UPDATE
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS tenant_operating_hours_tenant_delete ON tenant_operating_hours;
CREATE POLICY tenant_operating_hours_tenant_delete ON tenant_operating_hours
FOR DELETE
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS tenant_operating_hours_system_select ON tenant_operating_hours;
CREATE POLICY tenant_operating_hours_system_select ON tenant_operating_hours
FOR SELECT
USING (app.current_actor_kind() = 'system');

-- Stage-aware recipient resolution. Frontline = act:orders through any role
-- other than tenant_owner/tenant_admin. Senior = act:orders through
-- tenant_owner or tenant_admin. Empty pools fall back to the full authorized
-- pool so alerts are never dropped for unusual role layouts. Returns account
-- ids only; callable only by the internal system actor.
DROP FUNCTION IF EXISTS app.order_action_recipients_for_stage(TEXT, TEXT) CASCADE;
CREATE FUNCTION app.order_action_recipients_for_stage(p_tenant_id TEXT, p_stage TEXT)
RETURNS TABLE(account_id TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'app.order_action_recipients_for_stage is only callable within the internal system boundary';
  END IF;
  IF p_stage NOT IN ('initial', 'reminder', 'escalation') THEN
    RAISE EXCEPTION 'unknown reminder stage %', p_stage;
  END IF;

  -- Frontline pool: act:orders through non-owner/admin roles. Initial and
  -- reminder stages interrupt the people who run the counter first.
  IF p_stage IN ('initial', 'reminder') THEN
    RETURN QUERY
    SELECT DISTINCT a.id
    FROM "Account" a
    JOIN "AccountRole" ar ON ar."accountId" = a.id
    JOIN "Role" r ON r.code = ar."roleCode" AND r."scopeCode" = 'tenant'
    JOIN "RolePermission" rp ON rp."roleCode" = r.code
    JOIN "Permission" p
      ON p.code = rp."permissionCode"
     AND p."scopeCode" = rp."permissionScopeCode"
    WHERE a."scopeCode" = 'tenant'
      AND a."tenantId" = p_tenant_id
      AND a."accountStatusCode" = 'active'
      AND rp."permissionScopeCode" = 'tenant'
      AND p.code = 'act:orders'
      AND r.code NOT IN ('tenant_owner', 'tenant_admin')
    ORDER BY a.id;
    IF FOUND THEN
      RETURN;
    END IF;
  ELSE
    -- Escalation targets alternate authorized staff: the senior pool with
    -- anyone already interrupted at the initial stage removed. When that
    -- leaves nobody, fall back to the senior pool, then to the full pool,
    -- because an urgent re-alert always beats a silently dropped escalation.
    RETURN QUERY
    SELECT DISTINCT a.id
    FROM "Account" a
    JOIN "AccountRole" ar ON ar."accountId" = a.id
    JOIN "Role" r ON r.code = ar."roleCode" AND r."scopeCode" = 'tenant'
    JOIN "RolePermission" rp ON rp."roleCode" = r.code
    JOIN "Permission" p
      ON p.code = rp."permissionCode"
     AND p."scopeCode" = rp."permissionScopeCode"
    WHERE a."scopeCode" = 'tenant'
      AND a."tenantId" = p_tenant_id
      AND a."accountStatusCode" = 'active'
      AND rp."permissionScopeCode" = 'tenant'
      AND p.code = 'act:orders'
      AND r.code IN ('tenant_owner', 'tenant_admin')
      AND NOT EXISTS (
        SELECT 1
        FROM "AccountRole" ar2
        JOIN "Role" r2 ON r2.code = ar2."roleCode" AND r2."scopeCode" = 'tenant'
        JOIN "RolePermission" rp2 ON rp2."roleCode" = r2.code
        JOIN "Permission" p2
          ON p2.code = rp2."permissionCode"
         AND p2."scopeCode" = rp2."permissionScopeCode"
        WHERE ar2."accountId" = a.id
          AND rp2."permissionScopeCode" = 'tenant'
          AND p2.code = 'act:orders'
          AND r2.code NOT IN ('tenant_owner', 'tenant_admin')
      )
    ORDER BY a.id;
    IF FOUND THEN
      RETURN;
    END IF;

    RETURN QUERY
    SELECT DISTINCT a.id
    FROM "Account" a
    JOIN "AccountRole" ar ON ar."accountId" = a.id
    JOIN "Role" r ON r.code = ar."roleCode" AND r."scopeCode" = 'tenant'
    JOIN "RolePermission" rp ON rp."roleCode" = r.code
    JOIN "Permission" p
      ON p.code = rp."permissionCode"
     AND p."scopeCode" = rp."permissionScopeCode"
    WHERE a."scopeCode" = 'tenant'
      AND a."tenantId" = p_tenant_id
      AND a."accountStatusCode" = 'active'
      AND rp."permissionScopeCode" = 'tenant'
      AND p.code = 'act:orders'
      AND r.code IN ('tenant_owner', 'tenant_admin')
    ORDER BY a.id;
    IF FOUND THEN
      RETURN;
    END IF;
  END IF;

  -- Fallback: full authorized pool (identical to app.order_action_recipients).
  RETURN QUERY
  SELECT DISTINCT a.id
  FROM "Account" a
  JOIN "AccountRole" ar ON ar."accountId" = a.id
  JOIN "Role" r ON r.code = ar."roleCode" AND r."scopeCode" = 'tenant'
  JOIN "RolePermission" rp ON rp."roleCode" = r.code
  JOIN "Permission" p
    ON p.code = rp."permissionCode"
   AND p."scopeCode" = rp."permissionScopeCode"
  WHERE a."scopeCode" = 'tenant'
    AND a."tenantId" = p_tenant_id
    AND a."accountStatusCode" = 'active'
    AND rp."permissionScopeCode" = 'tenant'
    AND p.code = 'act:orders'
  ORDER BY a.id;
END;
$$;

ALTER FUNCTION app.order_action_recipients_for_stage(TEXT, TEXT) OWNER TO spareparts_bootstrap;
REVOKE ALL ON FUNCTION app.order_action_recipients_for_stage(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.order_action_recipients_for_stage(TEXT, TEXT) TO spareparts_app;

COMMIT;
