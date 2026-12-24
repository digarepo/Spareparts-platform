-- RLS-101: Durable order events, delivery work, merchant inbox, and worker heartbeat
--
-- Access patterns:
--   - customer/tenant/system business transactions INSERT order_events only
--     for the order transition being committed in that same transaction.
--   - the internal system actor fans out, claims, retries, suppresses, and
--     completes delivery rows. Platform actors may review and replay dead
--     letters; tenant actors never mutate queue state.
--   - merchant inbox entries are recipient-scoped for tenant reads and
--     read-state updates. Content fields are immutable for every actor.
--   - worker heartbeats are operational telemetry readable by platform actors
--     and writable only by the internal system actor.
--
-- The application role is a restricted non-owner role. Cross-tenant worker
-- scheduling is possible only under actor_kind='system'; no superuser or
-- table ownership is required.

BEGIN;

ALTER TABLE order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_events FORCE ROW LEVEL SECURITY;
ALTER TABLE order_event_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_event_deliveries FORCE ROW LEVEL SECURITY;
ALTER TABLE merchant_notification_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_notification_entries FORCE ROW LEVEL SECURITY;
ALTER TABLE order_event_worker_heartbeats ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_event_worker_heartbeats FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON order_events TO spareparts_app;
GRANT SELECT, INSERT, UPDATE ON order_event_deliveries TO spareparts_app;
GRANT SELECT, INSERT, UPDATE ON merchant_notification_entries TO spareparts_app;
GRANT SELECT, INSERT, UPDATE ON order_event_worker_heartbeats TO spareparts_app;

-- The no-login bootstrap role owns narrow recipient-resolution functions.
-- It cannot be used as a database login; these grants exist only so the
-- SECURITY DEFINER functions below can resolve authorization without giving
-- the cross-tenant worker broad IAM table SELECT rights.
GRANT SELECT ON "AccountRole", "Role", "Permission", "RolePermission" TO spareparts_bootstrap;

DROP POLICY IF EXISTS iam_bootstrap_fn_order_recipient_account_role ON "AccountRole";
CREATE POLICY iam_bootstrap_fn_order_recipient_account_role ON "AccountRole"
FOR SELECT
USING (current_user = 'spareparts_bootstrap');

DROP POLICY IF EXISTS iam_bootstrap_fn_order_recipient_role_permission ON "RolePermission";
CREATE POLICY iam_bootstrap_fn_order_recipient_role_permission ON "RolePermission"
FOR SELECT
USING (current_user = 'spareparts_bootstrap');

-- Narrow recipient resolution: active tenant accounts holding act:orders.
-- Returns account ids only, never email, phone, names, sessions, or other
-- personal data. Callable only under the internal system actor.
DROP FUNCTION IF EXISTS app.order_action_recipients(TEXT) CASCADE;
CREATE FUNCTION app.order_action_recipients(p_tenant_id TEXT)
RETURNS TABLE(account_id TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'app.order_action_recipients is only callable within the internal system boundary';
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
  ORDER BY a.id;
END;
$$;

ALTER FUNCTION app.order_action_recipients(TEXT) OWNER TO spareparts_bootstrap;
REVOKE ALL ON FUNCTION app.order_action_recipients(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.order_action_recipients(TEXT) TO spareparts_app;

-- Single-recipient revalidation immediately before delivery. This is the
-- revocation fence: removal, disablement, tenant movement, or loss of
-- act:orders after fan-out suppresses the send.
DROP FUNCTION IF EXISTS app.is_order_action_recipient(TEXT, TEXT) CASCADE;
CREATE FUNCTION app.is_order_action_recipient(p_tenant_id TEXT, p_account_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'system' THEN
    RAISE EXCEPTION 'app.is_order_action_recipient is only callable within the internal system boundary';
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM "Account" a
    JOIN "AccountRole" ar ON ar."accountId" = a.id
    JOIN "Role" r ON r.code = ar."roleCode" AND r."scopeCode" = 'tenant'
    JOIN "RolePermission" rp ON rp."roleCode" = r.code
    JOIN "Permission" p
      ON p.code = rp."permissionCode"
     AND p."scopeCode" = rp."permissionScopeCode"
    WHERE a.id = p_account_id
      AND a."scopeCode" = 'tenant'
      AND a."tenantId" = p_tenant_id
      AND a."accountStatusCode" = 'active'
      AND rp."permissionScopeCode" = 'tenant'
      AND p.code = 'act:orders'
  );
END;
$$;

ALTER FUNCTION app.is_order_action_recipient(TEXT, TEXT) OWNER TO spareparts_bootstrap;
REVOKE ALL ON FUNCTION app.is_order_action_recipient(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.is_order_action_recipient(TEXT, TEXT) TO spareparts_app;

-- Event truth guard: an outbox row must describe the committed order row and
-- the explicit status-history transition written in the same transaction.
-- This prevents a tenant/customer-scoped SQL writer from forging arbitrary
-- events for an order it can otherwise mutate.
CREATE OR REPLACE FUNCTION app.validate_order_event_insert() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  order_row RECORD;
  key_count INTEGER;
BEGIN
  SELECT id, tenant_id, customer_id, status, version
    INTO order_row
    FROM orders
   WHERE id = NEW.aggregate_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order event aggregate does not exist';
  END IF;
  IF NEW.aggregate_type <> 'order' THEN
    RAISE EXCEPTION 'order event aggregate type must be order';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM order_row.tenant_id THEN
    RAISE EXCEPTION 'order event tenant does not match its order';
  END IF;
  IF NEW.aggregate_version <> order_row.version THEN
    RAISE EXCEPTION 'order event version does not match the order aggregate version';
  END IF;

  SELECT COUNT(*) INTO key_count FROM jsonb_object_keys(NEW.payload);
  IF key_count <> 2
     OR NOT (NEW.payload ? 'previousStatus')
     OR NOT (NEW.payload ? 'newStatus') THEN
    RAISE EXCEPTION 'order event payload must contain exactly previousStatus and newStatus';
  END IF;
  IF (NEW.payload ->> 'newStatus') IS DISTINCT FROM order_row.status THEN
    RAISE EXCEPTION 'order event payload newStatus does not match the order row';
  END IF;

  IF NEW.transition_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM order_status_history h
    WHERE h.id = NEW.transition_id
      AND h.order_id = NEW.aggregate_id
      AND h.tenant_id = NEW.tenant_id
      AND h.previous_status IS NOT DISTINCT FROM (NEW.payload ->> 'previousStatus')
      AND h.new_status = (NEW.payload ->> 'newStatus')
  ) THEN
    RAISE EXCEPTION 'order event transition reference does not match order status history';
  END IF;

  IF NEW.event_type = 'order_created' AND (NEW.payload ->> 'previousStatus') IS NOT NULL THEN
    RAISE EXCEPTION 'order_created events must not have a previous status';
  END IF;
  IF NEW.event_type = 'order_status_changed' AND (NEW.payload ->> 'previousStatus') IS NULL THEN
    RAISE EXCEPTION 'order_status_changed events require a previous status';
  END IF;

  IF app.current_actor_kind() = 'customer'
     AND order_row.customer_id IS DISTINCT FROM nullif(current_setting('app.current_customer_id', true), '') THEN
    RAISE EXCEPTION 'customer actors may only record events for their own order transition';
  END IF;
  IF app.current_actor_kind() = 'tenant'
     AND NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'tenant actors may only record events in their tenant';
  END IF;
  IF app.current_actor_kind() IS NULL
     OR app.current_actor_kind() NOT IN ('customer', 'tenant', 'system') THEN
    RAISE EXCEPTION 'actor kind cannot record order events';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_events_validate_insert ON order_events;
CREATE TRIGGER order_events_validate_insert
BEFORE INSERT ON order_events
FOR EACH ROW EXECUTE FUNCTION app.validate_order_event_insert();

CREATE OR REPLACE FUNCTION app.guard_order_event_update() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.aggregate_type IS DISTINCT FROM OLD.aggregate_type
     OR NEW.aggregate_id IS DISTINCT FROM OLD.aggregate_id
     OR NEW.aggregate_version IS DISTINCT FROM OLD.aggregate_version
     OR NEW.transition_id IS DISTINCT FROM OLD.transition_id
     OR NEW.event_type IS DISTINCT FROM OLD.event_type
     OR NEW.schema_version IS DISTINCT FROM OLD.schema_version
     OR NEW.payload IS DISTINCT FROM OLD.payload
     OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'order event facts are immutable';
  END IF;
  IF OLD.fanout_completed_at IS NOT NULL
     AND NEW.fanout_completed_at IS DISTINCT FROM OLD.fanout_completed_at THEN
    RAISE EXCEPTION 'order event fanout completion cannot be rewritten';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_events_guard_update ON order_events;
CREATE TRIGGER order_events_guard_update
BEFORE UPDATE ON order_events
FOR EACH ROW EXECUTE FUNCTION app.guard_order_event_update();

CREATE OR REPLACE FUNCTION app.reject_order_event_delete() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'order events cannot be deleted';
END;
$$;

DROP TRIGGER IF EXISTS order_events_reject_delete ON order_events;
CREATE TRIGGER order_events_reject_delete
BEFORE DELETE ON order_events
FOR EACH ROW EXECUTE FUNCTION app.reject_order_event_delete();

-- Delivery rows must stay consistent with their immutable event reference.
-- Recipient authorization is enforced at fan-out insertion and re-evaluated
-- immediately before sending by the worker.
CREATE OR REPLACE FUNCTION app.validate_order_event_delivery_insert() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  event_row RECORD;
  existing_row RECORD;
BEGIN
  -- Repeatable fanout can race an uncertain commit. An exact identity
  -- duplicate must remain a no-op even if the recipient was revoked after the
  -- first commit; claim-time revalidation suppresses that existing row. A
  -- conflicting row with the same identity is corruption and still fails.
  SELECT id, tenant_id, order_id
    INTO existing_row
    FROM order_event_deliveries
   WHERE event_id = NEW.event_id
     AND recipient_account_id = NEW.recipient_account_id
     AND channel = NEW.channel
     AND reminder_stage = NEW.reminder_stage;
  IF FOUND THEN
    IF existing_row.tenant_id IS DISTINCT FROM NEW.tenant_id
       OR existing_row.order_id IS DISTINCT FROM NEW.order_id THEN
      RAISE EXCEPTION 'delivery identity conflicts with existing tenant or order';
    END IF;
    RETURN NEW;
  END IF;

  SELECT id, tenant_id, aggregate_id
    INTO event_row
    FROM order_events
   WHERE id = NEW.event_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'delivery event does not exist';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM event_row.tenant_id
     OR NEW.order_id IS DISTINCT FROM event_row.aggregate_id THEN
    RAISE EXCEPTION 'delivery tenant or order does not match its event';
  END IF;
  IF NEW.status <> 'pending' OR NEW.attempts <> 0 OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'new delivery rows must start pending with zero attempts';
  END IF;
  IF NEW.next_attempt_at < NEW.scheduled_at THEN
    RAISE EXCEPTION 'delivery next attempt cannot precede its scheduled time';
  END IF;
  IF NOT app.is_order_action_recipient(NEW.tenant_id, NEW.recipient_account_id) THEN
    RAISE EXCEPTION 'delivery recipient is not an active authorized order actor';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_event_deliveries_validate_insert ON order_event_deliveries;
CREATE TRIGGER order_event_deliveries_validate_insert
BEFORE INSERT ON order_event_deliveries
FOR EACH ROW EXECUTE FUNCTION app.validate_order_event_delivery_insert();

-- Delivery identity fields are immutable. Platform replay may only reopen a
-- dead row into a fresh pending state; it may never retarget recipient,
-- tenant, order, channel, or stage. The system worker may mutate operational
-- claim/attempt/outcome fields because that is its queue-processing role.
CREATE OR REPLACE FUNCTION app.guard_order_event_delivery_update() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.recipient_account_id IS DISTINCT FROM OLD.recipient_account_id
     OR NEW.channel IS DISTINCT FROM OLD.channel
     OR NEW.reminder_stage IS DISTINCT FROM OLD.reminder_stage
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'order event delivery identity fields are immutable';
  END IF;

  IF app.current_actor_kind() = 'platform' THEN
    IF OLD.status <> 'dead'
       OR NEW.status <> 'pending'
       OR NEW.attempts <> 0
       OR NEW.completed_at IS NOT NULL
       OR NEW.claimed_by IS NOT NULL
       OR NEW.claim_token IS NOT NULL
       OR NEW.claimed_at IS NOT NULL
       OR NEW.claim_expires_at IS NOT NULL
       OR NEW.last_attempt_at IS NOT NULL
       OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
       OR NEW.next_attempt_at IS DISTINCT FROM OLD.next_attempt_at
       OR NEW.max_attempts IS DISTINCT FROM OLD.max_attempts
       OR NEW.outcome IS NOT NULL
       OR NEW.diagnostic_ref IS DISTINCT FROM OLD.diagnostic_ref
       OR NEW.provider_message_ref IS DISTINCT FROM OLD.provider_message_ref THEN
      RAISE EXCEPTION 'platform actors may only replay dead-letter deliveries into a fresh pending state';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_event_deliveries_guard_update ON order_event_deliveries;
CREATE TRIGGER order_event_deliveries_guard_update
BEFORE UPDATE ON order_event_deliveries
FOR EACH ROW EXECUTE FUNCTION app.guard_order_event_delivery_update();

DROP TRIGGER IF EXISTS order_event_deliveries_reject_delete ON order_event_deliveries;
CREATE TRIGGER order_event_deliveries_reject_delete
BEFORE DELETE ON order_event_deliveries
FOR EACH ROW EXECUTE FUNCTION app.reject_order_event_delete();

-- Inbox entries must exactly match their delivery identity. Only read_at is
-- mutable, so notification history cannot be rewritten after delivery.
CREATE OR REPLACE FUNCTION app.validate_merchant_notification_insert() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
DECLARE
  delivery_row RECORD;
BEGIN
  SELECT id, event_id, tenant_id, order_id, recipient_account_id, reminder_stage
    INTO delivery_row
    FROM order_event_deliveries
   WHERE id = NEW.delivery_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'merchant notification delivery does not exist';
  END IF;
  IF NEW.event_id IS DISTINCT FROM delivery_row.event_id
     OR NEW.tenant_id IS DISTINCT FROM delivery_row.tenant_id
     OR NEW.order_id IS DISTINCT FROM delivery_row.order_id
     OR NEW.recipient_account_id IS DISTINCT FROM delivery_row.recipient_account_id
     OR NEW.reminder_stage IS DISTINCT FROM delivery_row.reminder_stage THEN
    RAISE EXCEPTION 'merchant notification does not match its delivery';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS merchant_notification_entries_validate_insert ON merchant_notification_entries;
CREATE TRIGGER merchant_notification_entries_validate_insert
BEFORE INSERT ON merchant_notification_entries
FOR EACH ROW EXECUTE FUNCTION app.validate_merchant_notification_insert();

CREATE OR REPLACE FUNCTION app.guard_merchant_notification_update() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.recipient_account_id IS DISTINCT FROM OLD.recipient_account_id
     OR NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.delivery_id IS DISTINCT FROM OLD.delivery_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.reminder_stage IS DISTINCT FROM OLD.reminder_stage
     OR NEW.schema_version IS DISTINCT FROM OLD.schema_version
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'merchant notification content is immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS merchant_notification_entries_guard_update ON merchant_notification_entries;
CREATE TRIGGER merchant_notification_entries_guard_update
BEFORE UPDATE ON merchant_notification_entries
FOR EACH ROW EXECUTE FUNCTION app.guard_merchant_notification_update();

DROP TRIGGER IF EXISTS merchant_notification_entries_reject_delete ON merchant_notification_entries;
CREATE TRIGGER merchant_notification_entries_reject_delete
BEFORE DELETE ON merchant_notification_entries
FOR EACH ROW EXECUTE FUNCTION app.reject_order_event_delete();

-- order_events policies
DROP POLICY IF EXISTS order_events_tenant_select ON order_events;
CREATE POLICY order_events_tenant_select ON order_events
FOR SELECT
USING (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS order_events_customer_select ON order_events;
CREATE POLICY order_events_customer_select ON order_events
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id = aggregate_id
      AND o.tenant_id = order_events.tenant_id
      AND o.customer_id = nullif(current_setting('app.current_customer_id', true), '')
  )
);

DROP POLICY IF EXISTS order_events_platform_select ON order_events;
CREATE POLICY order_events_platform_select ON order_events
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS order_events_system_select ON order_events;
CREATE POLICY order_events_system_select ON order_events
FOR SELECT
USING (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS order_events_tenant_insert ON order_events;
CREATE POLICY order_events_tenant_insert ON order_events
FOR INSERT
WITH CHECK (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id());

DROP POLICY IF EXISTS order_events_customer_insert ON order_events;
CREATE POLICY order_events_customer_insert ON order_events
FOR INSERT
WITH CHECK (
  app.current_actor_kind() = 'customer'
  AND EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id = aggregate_id
      AND o.tenant_id = order_events.tenant_id
      AND o.customer_id = nullif(current_setting('app.current_customer_id', true), '')
  )
);

DROP POLICY IF EXISTS order_events_system_insert ON order_events;
CREATE POLICY order_events_system_insert ON order_events
FOR INSERT
WITH CHECK (app.current_actor_kind() = 'system');

DROP POLICY IF EXISTS order_events_system_update ON order_events;
CREATE POLICY order_events_system_update ON order_events
FOR UPDATE
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- delivery queue policies
DROP POLICY IF EXISTS order_event_deliveries_platform_select ON order_event_deliveries;
CREATE POLICY order_event_deliveries_platform_select ON order_event_deliveries
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS order_event_deliveries_platform_update ON order_event_deliveries;
CREATE POLICY order_event_deliveries_platform_update ON order_event_deliveries
FOR UPDATE
USING (app.current_actor_kind() = 'platform')
WITH CHECK (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS order_event_deliveries_system_all ON order_event_deliveries;
CREATE POLICY order_event_deliveries_system_all ON order_event_deliveries
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- merchant inbox policies: recipients see and mutate only their own rows;
-- the update trigger limits that mutation to read_at.
DROP POLICY IF EXISTS merchant_notification_entries_recipient_select ON merchant_notification_entries;
CREATE POLICY merchant_notification_entries_recipient_select ON merchant_notification_entries
FOR SELECT
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
  AND recipient_account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_notification_entries_recipient_update ON merchant_notification_entries;
CREATE POLICY merchant_notification_entries_recipient_update ON merchant_notification_entries
FOR UPDATE
USING (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
  AND recipient_account_id = nullif(current_setting('app.account_id', true), '')
)
WITH CHECK (
  app.current_actor_kind() = 'tenant'
  AND tenant_id = app.current_tenant_id()
  AND recipient_account_id = nullif(current_setting('app.account_id', true), '')
);

DROP POLICY IF EXISTS merchant_notification_entries_platform_select ON merchant_notification_entries;
CREATE POLICY merchant_notification_entries_platform_select ON merchant_notification_entries
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS merchant_notification_entries_system_all ON merchant_notification_entries;
CREATE POLICY merchant_notification_entries_system_all ON merchant_notification_entries
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

-- heartbeat policies
DROP POLICY IF EXISTS order_event_worker_heartbeats_platform_select ON order_event_worker_heartbeats;
CREATE POLICY order_event_worker_heartbeats_platform_select ON order_event_worker_heartbeats
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS order_event_worker_heartbeats_system_all ON order_event_worker_heartbeats;
CREATE POLICY order_event_worker_heartbeats_system_all ON order_event_worker_heartbeats
FOR ALL
USING (app.current_actor_kind() = 'system')
WITH CHECK (app.current_actor_kind() = 'system');

COMMIT;
