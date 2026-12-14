-- RLS-88: Guest-to-account conversion authority
-- Blueprints: Domain B (fail-closed data authority), Domain D (guests are not
-- identities), Domain N (cart/order intent), Domain O (immutable snapshots),
-- Domain P (explicit, attributable, auditable one-way transitions)
--
-- A guest possession token cannot become an identity. These functions are the
-- narrow conversion boundary at which a verified customer Account, already
-- present in the customer RLS session context, also proves possession of the
-- opaque guest token. The functions derive both sides internally; callers can
-- never name another account, guest context, cart, or order.
--
-- Payment amounts, provider references, lifecycle state, order items, address
-- snapshots, totals, and statuses are never rewritten. Order ownership and
-- denormalized order-item ownership are the only order-side fields changed.
-- Existing payment artifacts keep their immutable synthetic guest attribution
-- as financial evidence. The SELECT-only policies below explicitly authorize
-- artifact visibility through current claimed-order ownership; no financial
-- artifact attribution is rewritten.

BEGIN;

-- ---------------------------------------------------------------------------
-- Append-only internal conversion audit evidence
-- ---------------------------------------------------------------------------

ALTER TABLE guest_conversion_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_conversion_audit FORCE ROW LEVEL SECURITY;

GRANT SELECT ON guest_conversion_audit TO spareparts_app;
GRANT SELECT, INSERT ON guest_conversion_audit TO spareparts_bootstrap;

DROP POLICY IF EXISTS guest_conversion_audit_platform_select ON guest_conversion_audit;
CREATE POLICY guest_conversion_audit_platform_select ON guest_conversion_audit
FOR SELECT
USING (app.current_actor_kind() = 'platform');

DROP POLICY IF EXISTS guest_conversion_audit_bootstrap_select ON guest_conversion_audit;
CREATE POLICY guest_conversion_audit_bootstrap_select ON guest_conversion_audit
FOR SELECT TO spareparts_bootstrap
USING (current_user = 'spareparts_bootstrap');

DROP POLICY IF EXISTS guest_conversion_audit_bootstrap_insert ON guest_conversion_audit;
CREATE POLICY guest_conversion_audit_bootstrap_insert ON guest_conversion_audit
FOR INSERT TO spareparts_bootstrap
WITH CHECK (current_user = 'spareparts_bootstrap');

CREATE OR REPLACE FUNCTION app.reject_guest_conversion_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'guest conversion audit rows are immutable';
END;
$$;

DROP TRIGGER IF EXISTS guest_conversion_audit_reject_mutation ON guest_conversion_audit;
CREATE TRIGGER guest_conversion_audit_reject_mutation
BEFORE UPDATE OR DELETE ON guest_conversion_audit
FOR EACH ROW
EXECUTE FUNCTION app.reject_guest_conversion_audit_mutation();

REVOKE ALL ON FUNCTION app.reject_guest_conversion_audit_mutation() FROM PUBLIC;

-- Correct the original guest-session bootstrap policies to the same
-- current_user-keyed boundary used by IAM bootstrap functions. Role membership
-- alone must never satisfy them: only the SECURITY DEFINER owner context may.
DROP POLICY IF EXISTS guest_sessions_bootstrap_select ON guest_sessions;
CREATE POLICY guest_sessions_bootstrap_select ON guest_sessions
FOR SELECT TO spareparts_bootstrap
USING (current_user = 'spareparts_bootstrap');
DROP POLICY IF EXISTS guest_sessions_bootstrap_insert ON guest_sessions;
CREATE POLICY guest_sessions_bootstrap_insert ON guest_sessions
FOR INSERT TO spareparts_bootstrap
WITH CHECK (current_user = 'spareparts_bootstrap');
DROP POLICY IF EXISTS guest_sessions_bootstrap_delete ON guest_sessions;
CREATE POLICY guest_sessions_bootstrap_delete ON guest_sessions
FOR DELETE TO spareparts_bootstrap
USING (current_user = 'spareparts_bootstrap');

-- ---------------------------------------------------------------------------
-- Bootstrap-only row access used inside the conversion functions
-- ---------------------------------------------------------------------------
-- FORCE RLS applies even to function owners, so the NOLOGIN bootstrap role
-- needs explicit policies. These policies are broad at the row layer but are
-- unreachable from application sessions: no role membership is granted and
-- EXECUTE is limited to the narrow functions below. The functions themselves
-- derive row sets from the verified customer context plus token-resolved
-- guest owner and enforce all invariant checks before writing.

DROP POLICY IF EXISTS guest_conversion_bootstrap_carts ON carts;
CREATE POLICY guest_conversion_bootstrap_carts ON carts
FOR ALL TO spareparts_bootstrap
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

DROP POLICY IF EXISTS guest_conversion_bootstrap_cart_items ON cart_items;
CREATE POLICY guest_conversion_bootstrap_cart_items ON cart_items
FOR ALL TO spareparts_bootstrap
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

DROP POLICY IF EXISTS guest_conversion_bootstrap_orders ON orders;
CREATE POLICY guest_conversion_bootstrap_orders ON orders
FOR ALL TO spareparts_bootstrap
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

DROP POLICY IF EXISTS guest_conversion_bootstrap_order_items ON order_items;
CREATE POLICY guest_conversion_bootstrap_order_items ON order_items
FOR ALL TO spareparts_bootstrap
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

GRANT SELECT, UPDATE ON carts, orders, order_items TO spareparts_bootstrap;
GRANT SELECT, UPDATE, DELETE ON cart_items TO spareparts_bootstrap;
GRANT UPDATE ON guest_sessions TO spareparts_bootstrap;
-- Status lookup visibility is required while PostgreSQL ORs the narrowly keyed
-- bootstrap conversion policies with the pre-existing actor policies on orders.
-- Lookup values are non-sensitive taxonomy metadata only.
GRANT SELECT ON "CartStatus", "OrderStatus" TO spareparts_bootstrap;

-- ---------------------------------------------------------------------------
-- Claimed-order visibility for immutable commerce evidence
-- ---------------------------------------------------------------------------
-- Conversion never rewrites payment or receipt customer attribution. Doing so
-- would violate their immutable evidence guards and falsely rewrite the actor
-- context present at creation. Read authority, however, follows current order
-- ownership: once an order is claimed, its owner must be able to read the
-- payment/receipt artifacts attached to that order for continuity and support.
-- These SELECT-only expansions therefore expose no additional rows before
-- ownership transfer and never weaken the immutable write guards.

DROP POLICY IF EXISTS payments_customer_select ON payments;
CREATE POLICY payments_customer_select ON payments
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND (
    customer_id = current_setting('app.current_customer_id', true)
    OR order_id IN (
      SELECT id FROM orders
      WHERE customer_id = current_setting('app.current_customer_id', true)
    )
  )
);

DROP POLICY IF EXISTS payment_coverage_projections_customer_select ON payment_coverage_projections;
CREATE POLICY payment_coverage_projections_customer_select ON payment_coverage_projections
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND (
    customer_id = current_setting('app.current_customer_id', true)
    OR order_id IN (
      SELECT id FROM orders
      WHERE customer_id = current_setting('app.current_customer_id', true)
    )
  )
);

DROP POLICY IF EXISTS payment_sessions_customer_select ON payment_sessions;
CREATE POLICY payment_sessions_customer_select ON payment_sessions
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND (
    customer_id = current_setting('app.current_customer_id', true)
    OR id IN (
      SELECT pso.payment_session_id
      FROM payment_session_orders pso
      JOIN orders o ON o.id = pso.order_id
      WHERE o.customer_id = current_setting('app.current_customer_id', true)
    )
  )
);

DROP POLICY IF EXISTS payment_session_orders_customer_select ON payment_session_orders;
CREATE POLICY payment_session_orders_customer_select ON payment_session_orders
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND order_id IN (
    SELECT id FROM orders
    WHERE customer_id = current_setting('app.current_customer_id', true)
  )
);

DROP POLICY IF EXISTS payment_session_splits_customer_select ON payment_session_splits;
CREATE POLICY payment_session_splits_customer_select ON payment_session_splits
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND order_id IN (
    SELECT id FROM orders
    WHERE customer_id = current_setting('app.current_customer_id', true)
  )
);

DROP POLICY IF EXISTS payment_escrow_controls_customer_select ON payment_escrow_controls;
CREATE POLICY payment_escrow_controls_customer_select ON payment_escrow_controls
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND payment_split_id IN (
    SELECT pss.id
    FROM payment_session_splits pss
    JOIN orders o ON o.id = pss.order_id
    WHERE o.customer_id = current_setting('app.current_customer_id', true)
  )
);

DROP POLICY IF EXISTS buyer_receipt_confirmations_customer_select ON buyer_receipt_confirmations;
CREATE POLICY buyer_receipt_confirmations_customer_select ON buyer_receipt_confirmations
FOR SELECT
USING (
  app.current_actor_kind() = 'customer'
  AND (
    customer_id = current_setting('app.current_customer_id', true)
    OR order_id IN (
      SELECT id FROM orders
      WHERE customer_id = current_setting('app.current_customer_id', true)
    )
  )
);

DROP POLICY IF EXISTS guest_sessions_conversion_bootstrap_update ON guest_sessions;
CREATE POLICY guest_sessions_conversion_bootstrap_update ON guest_sessions
FOR UPDATE TO spareparts_bootstrap
USING (current_user = 'spareparts_bootstrap')
WITH CHECK (current_user = 'spareparts_bootstrap');

-- ---------------------------------------------------------------------------
-- app.merge_guest_cart(...)
--
-- Merges every active cart owned by the token-resolved guest into the verified
-- customer Account. If no active customer cart exists for a tenant, the guest
-- cart row and its lines are transferred unchanged. If one exists, lines move
-- or combine. Duplicate quantities must fit the cart maximum. When duplicate
-- lines carry different observed price snapshots, the newest observed price is
-- used for the combined mutable cart line and both the response and cart
-- metadata mark the result for explicit validation. Checkout/order snapshots
-- are untouched because no order is created or mutated here.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS app.merge_guest_cart(TEXT, TEXT, TEXT, TEXT) CASCADE;
CREATE FUNCTION app.merge_guest_cart(
  p_guest_token TEXT,
  p_account_id TEXT,
  p_identity_id TEXT,
  p_correlation_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account RECORD;
  v_session RECORD;
  v_cart RECORD;
  v_target_cart RECORD;
  v_item RECORD;
  v_target_item RECORD;
  v_audit_id TEXT := 'gca_' || public.generate_ulid();
  v_results JSONB := '[]'::jsonb;
  v_cart_ids JSONB := '[]'::jsonb;
  v_merged_cart_count INTEGER := 0;
  v_merged_line_count INTEGER := 0;
  v_total_combined_count INTEGER := 0;
  v_any_requires_validation BOOLEAN := false;
  v_requires_validation BOOLEAN;
  v_target_cart_id TEXT;
  v_mode TEXT;
  v_line_count INTEGER;
  v_combined_count INTEGER;
  v_new_quantity INTEGER;
  v_selected_price TEXT;
  v_selected_capture TIMESTAMP(3);
  v_price_conflict BOOLEAN;
  v_item_lines INTEGER;
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'customer'
     OR nullif(current_setting('app.account_id', true), '') IS DISTINCT FROM p_account_id
     OR nullif(current_setting('app.current_customer_id', true), '') IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_FORBIDDEN: verified customer context required';
  END IF;

  SELECT a.id, a."identityId", i.email, i.email_verified_at
  INTO v_account
  FROM "Account" a
  JOIN "Identity" i ON i.id = a."identityId"
  WHERE a.id = p_account_id
    AND a."identityId" = p_identity_id
    AND a."scopeCode" = 'customer'
    AND a."tenantId" IS NULL
    AND a."accountStatusCode" = 'active'
    AND i."lifecycleStatusCode" = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_FORBIDDEN: customer account and identity do not match an active customer account';
  END IF;

  SELECT gs.id, gs.customer_id
  INTO v_session
  FROM guest_sessions gs
  WHERE gs.token_hash = encode(digest(p_guest_token, 'sha256'), 'hex')
    AND gs.expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_UNAUTHENTICATED: invalid or expired guest session token';
  END IF;

  -- Cart possession is a one-way conversion proof. Once real cart intent has
  -- moved to one Account, another Account presenting the same token cannot
  -- replay it as an empty/no-op conversion.
  IF EXISTS (
    SELECT 1
    FROM guest_conversion_audit audit
    WHERE audit.operation = 'cart_merge'
      AND audit.guest_session_id = v_session.id
      AND audit.account_id <> p_account_id
      AND audit.outcome = 'succeeded'
  ) THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_FORBIDDEN: guest cart history is already merged by another customer';
  END IF;

  -- Serialize repeat conversion calls and lock the currently visible cart
  -- rows in tenant/id order. Unique constraints provide final race protection.
  PERFORM c.id
  FROM carts c
  WHERE c.customer_id = v_session.customer_id
    AND c.status = 'active'
    AND EXISTS (SELECT 1 FROM cart_items ci WHERE ci.cart_id = c.id)
  ORDER BY c.tenant_id, c.id
  FOR UPDATE;

  PERFORM c.id
  FROM carts c
  WHERE c.customer_id = p_account_id
    AND c.status = 'active'
    AND c.tenant_id IN (
      SELECT tenant_id FROM carts c
      WHERE c.customer_id = v_session.customer_id
        AND c.status = 'active'
        AND EXISTS (SELECT 1 FROM cart_items ci WHERE ci.cart_id = c.id)
    )
  ORDER BY c.tenant_id, c.id
  FOR UPDATE;

  PERFORM ci.id
  FROM cart_items ci
  JOIN carts c ON c.id = ci.cart_id
  WHERE c.status = 'active'
    AND c.customer_id IN (p_account_id, v_session.customer_id)
  ORDER BY ci.cart_id, ci.id
  FOR UPDATE;

  -- Empty active carts are mutable shells, not mergeable intent. Leaving them
  -- guest-owned preserves their reuse if the guest later adds lines, and makes
  -- a shell-only invocation an honest noop instead of a false success.
  -- Combining two lines may never silently discard quantity. Overflow is a
  -- fail-closed conflict before any row changes rather than a capped merge.
  IF EXISTS (
    SELECT 1
    FROM carts gc
    JOIN cart_items gi ON gi.cart_id = gc.id
    JOIN carts tc ON tc.customer_id = p_account_id
      AND tc.tenant_id = gc.tenant_id
      AND tc.status = 'active'
    JOIN cart_items ti ON ti.cart_id = tc.id
      AND ti.catalog_variant_id = gi.catalog_variant_id
    WHERE gc.customer_id = v_session.customer_id
      AND gc.status = 'active'
      AND gi.quantity + ti.quantity > 999
  ) THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_CONFLICT: merged line quantity would exceed the cart maximum';
  END IF;

  FOR v_cart IN
    SELECT c.*
    FROM carts c
    WHERE c.customer_id = v_session.customer_id
      AND c.status = 'active'
      AND EXISTS (SELECT 1 FROM cart_items ci WHERE ci.cart_id = c.id)
    ORDER BY c.tenant_id, c.id
  LOOP
    SELECT * INTO v_target_cart
    FROM carts
    WHERE customer_id = p_account_id
      AND tenant_id = v_cart.tenant_id
      AND status = 'active';

    v_line_count := 0;
    v_combined_count := 0;
    v_requires_validation := false;

    IF NOT FOUND THEN
      -- A non-active cart still occupies the schema's global
      -- (customer_id, tenant_id) uniqueness. Rewriting its lifecycle would be
      -- dishonest, so this boundary fails closed instead of resurrecting or
      -- deleting historical cart state.
      IF EXISTS (
        SELECT 1 FROM carts
        WHERE customer_id = p_account_id
          AND tenant_id = v_cart.tenant_id
      ) THEN
        RAISE EXCEPTION 'GUEST_CONVERSION_CONFLICT: existing inactive customer cart prevents safe tenant cart transfer';
      END IF;

      UPDATE carts
      SET customer_id = p_account_id,
          metadata = (
            CASE WHEN jsonb_typeof(carts.metadata) = 'object' THEN carts.metadata ELSE '{}'::jsonb END
          ) || jsonb_build_object(
            'guestConversion',
            jsonb_build_object(
              'claimReference', v_audit_id,
              'requiresValidation', false,
              'priceSnapshotPolicy', 'transferred unchanged'
            )
          ),
          updated_at = now()
      WHERE id = v_cart.id;

      UPDATE cart_items
      SET customer_id = p_account_id,
          updated_at = now()
      WHERE cart_id = v_cart.id;
      GET DIAGNOSTICS v_item_lines = ROW_COUNT;

      v_target_cart_id := v_cart.id;
      v_mode := 'transferred';
      v_line_count := v_item_lines;
    ELSE
      v_target_cart_id := v_target_cart.id;
      v_mode := 'merged';

      FOR v_item IN
        SELECT *
        FROM cart_items
        WHERE cart_id = v_cart.id
        ORDER BY id
      LOOP
        SELECT * INTO v_target_item
        FROM cart_items
        WHERE cart_id = v_target_cart_id
          AND catalog_variant_id = v_item.catalog_variant_id
        FOR UPDATE;

        IF FOUND THEN
          v_new_quantity := v_target_item.quantity + v_item.quantity;
          IF v_item.price_captured_at > v_target_item.price_captured_at THEN
            v_selected_price := v_item.observed_unit_price;
            v_selected_capture := v_item.price_captured_at;
          ELSE
            v_selected_price := v_target_item.observed_unit_price;
            v_selected_capture := v_target_item.price_captured_at;
          END IF;
          v_price_conflict := v_item.observed_unit_price IS DISTINCT FROM v_target_item.observed_unit_price;
          v_requires_validation := v_requires_validation OR v_price_conflict;

          UPDATE cart_items
          SET quantity = v_new_quantity,
              observed_unit_price = v_selected_price,
              line_total = ROUND(v_selected_price::numeric * v_new_quantity, 2)::text,
              price_captured_at = v_selected_capture,
              metadata = (
                CASE WHEN jsonb_typeof(cart_items.metadata) = 'object' THEN cart_items.metadata ELSE '{}'::jsonb END
              ) || jsonb_build_object(
                'guestConversion',
                jsonb_build_object(
                  'claimReference', v_audit_id,
                  'combinedQuantity', v_new_quantity,
                  'sourceObservedUnitPrice', v_item.observed_unit_price,
                  'targetObservedUnitPrice', v_target_item.observed_unit_price,
                  'selectedPriceCapturedAt', v_selected_capture,
                  'requiresValidation', v_price_conflict
                )
              ),
              updated_at = now()
          WHERE id = v_target_item.id;

          -- The quantity now lives in the target line. Remove the consumed
          -- source line so merge remains a move, not a duplication.
          DELETE FROM cart_items WHERE id = v_item.id;
          v_combined_count := v_combined_count + 1;
        ELSE
          UPDATE cart_items
          SET cart_id = v_target_cart_id,
              customer_id = p_account_id,
              updated_at = now()
          WHERE id = v_item.id;
        END IF;

        v_line_count := v_line_count + 1;
      END LOOP;

      UPDATE carts
      SET status = 'deleted',
          metadata = (
            CASE WHEN jsonb_typeof(carts.metadata) = 'object' THEN carts.metadata ELSE '{}'::jsonb END
          ) || jsonb_build_object(
            'guestConversion',
            jsonb_build_object('claimReference', v_audit_id, 'mergedIntoCartId', v_target_cart_id)
          ),
          updated_at = now()
      WHERE id = v_cart.id;

      UPDATE carts
      SET metadata = (
            CASE WHEN jsonb_typeof(carts.metadata) = 'object' THEN carts.metadata ELSE '{}'::jsonb END
          ) || jsonb_build_object(
            'guestConversion',
            jsonb_build_object(
              'claimReference', v_audit_id,
              'sourceCartId', v_cart.id,
              'requiresValidation', v_requires_validation,
              'priceSnapshotPolicy', 'newest priceCapturedAt selected for combined mutable lines'
            )
          ),
          updated_at = now()
      WHERE id = v_target_cart_id;
    END IF;

    v_merged_cart_count := v_merged_cart_count + 1;
    v_merged_line_count := v_merged_line_count + v_line_count;
    v_total_combined_count := v_total_combined_count + v_combined_count;
    v_any_requires_validation := v_any_requires_validation OR v_requires_validation;
    v_cart_ids := v_cart_ids || jsonb_build_array(to_jsonb(v_cart.id));
    v_results := v_results || jsonb_build_array(
      jsonb_build_object(
        'sourceCartId', v_cart.id,
        'targetCartId', v_target_cart_id,
        'tenantId', v_cart.tenant_id,
        'mode', v_mode,
        'lineCount', v_line_count,
        'combinedLineCount', v_combined_count,
        'requiresValidation', v_requires_validation
      )
    );
  END LOOP;

  INSERT INTO guest_conversion_audit (
    id, operation, outcome, account_id, identity_id,
    guest_session_id, guest_customer_id, cart_ids, order_ids, detail, correlation_id
  ) VALUES (
    v_audit_id,
    'cart_merge',
    CASE WHEN v_merged_cart_count = 0 THEN 'noop' ELSE 'succeeded' END,
    p_account_id,
    p_identity_id,
    v_session.id,
    v_session.customer_id,
    v_cart_ids,
    '[]'::jsonb,
    jsonb_build_object(
      'carts', v_results,
      'mergedCartCount', v_merged_cart_count,
      'mergedLineCount', v_merged_line_count,
      'combinedLineCount', v_total_combined_count,
      'requiresValidation', v_any_requires_validation
    ),
    nullif(p_correlation_id, '')
  ) ;

  RETURN jsonb_build_object(
    'status', CASE WHEN v_merged_cart_count = 0 THEN 'noop' ELSE 'merged' END,
    'claimReference', v_audit_id,
    'mergedCartCount', v_merged_cart_count,
    'mergedLineCount', v_merged_line_count,
    'combinedLineCount', v_total_combined_count,
    'requiresValidation', v_any_requires_validation,
    'carts', v_results
  );
END;
$$;
ALTER FUNCTION app.merge_guest_cart(TEXT, TEXT, TEXT, TEXT) OWNER TO spareparts_bootstrap;

-- ---------------------------------------------------------------------------
-- app.claim_guest_orders(...)
--
-- Claims a bounded server-selected set of guest orders. Eligibility requires
-- all of: the token resolves to the current owning synthetic guest context;
-- the authenticated Account belongs to the supplied verified identity; the
-- identity email is verified; and checkout metadata.contactEmail matches that
-- authoritative identity email case-insensitively after trimming. Client input
-- cannot select order ids. Only orders.customer_id and order_items.customer_id
-- are rewritten. Payment artifacts, statuses, addresses, totals, item pricing,
-- item names, variant snapshots, metadata, and timestamps are not modified.
-- Row locks plus the append-only audit row make retries naturally idempotent:
-- a replay finds no remaining guest-owned rows and returns prior claimed ids
-- as already claimed rather than mutating them again.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS app.claim_guest_orders(TEXT, TEXT, TEXT, TEXT) CASCADE;
CREATE FUNCTION app.claim_guest_orders(
  p_guest_token TEXT,
  p_account_id TEXT,
  p_identity_id TEXT,
  p_correlation_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account RECORD;
  v_session RECORD;
  v_audit_id TEXT := 'gca_' || public.generate_ulid();
  v_order_ids TEXT[];
  v_order_ids_json JSONB;
  v_prior_order_ids JSONB := '[]'::jsonb;
  v_claim_count INTEGER;
  v_update_count INTEGER;
  v_total_eligible INTEGER;
  v_remaining INTEGER;
  v_outcome TEXT;
  v_status TEXT;
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'customer'
     OR nullif(current_setting('app.account_id', true), '') IS DISTINCT FROM p_account_id
     OR nullif(current_setting('app.current_customer_id', true), '') IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_FORBIDDEN: verified customer context required';
  END IF;

  SELECT a.id, a."identityId", i.email, i.email_verified_at
  INTO v_account
  FROM "Account" a
  JOIN "Identity" i ON i.id = a."identityId"
  WHERE a.id = p_account_id
    AND a."identityId" = p_identity_id
    AND a."scopeCode" = 'customer'
    AND a."tenantId" IS NULL
    AND a."accountStatusCode" = 'active'
    AND i."lifecycleStatusCode" = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_FORBIDDEN: customer account and identity do not match an active customer account';
  END IF;

  IF v_account.email_verified_at IS NULL THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_UNVERIFIED: customer email must be verified before guest orders can be claimed';
  END IF;

  SELECT gs.id, gs.customer_id
  INTO v_session
  FROM guest_sessions gs
  WHERE gs.token_hash = encode(digest(p_guest_token, 'sha256'), 'hex')
    AND gs.expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_UNAUTHENTICATED: invalid or expired guest session token';
  END IF;

  SELECT COALESCE(jsonb_agg(DISTINCT element.value), '[]'::jsonb)
  INTO v_prior_order_ids
  FROM guest_conversion_audit audit
  CROSS JOIN LATERAL jsonb_array_elements_text(audit.order_ids) AS element(value)
  WHERE audit.operation = 'order_claim'
    AND audit.account_id = p_account_id
    AND audit.guest_session_id = v_session.id
    AND audit.outcome IN ('succeeded', 'noop');

  -- A successful claim irreversibly binds this guest order history to one
  -- Account. Another customer presenting the same possession token afterward
  -- is a cross-customer replay/theft attempt, not a valid empty conversion.
  IF EXISTS (
    SELECT 1
    FROM guest_conversion_audit audit
    WHERE audit.operation = 'order_claim'
      AND audit.guest_session_id = v_session.id
      AND audit.account_id <> p_account_id
      AND audit.outcome = 'succeeded'
  ) THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_FORBIDDEN: guest order history is already claimed by another customer';
  END IF;

  SELECT count(*) INTO v_total_eligible
  FROM orders o
  WHERE o.customer_id = v_session.customer_id
    AND lower(btrim(COALESCE(o.metadata ->> 'contactEmail', ''))) = lower(btrim(v_account.email));

  -- A token owner with real orders but no authoritative email match must fail
  -- closed. Returning a noop in that case would make an ownership-evidence
  -- mismatch indistinguishable from a genuinely empty guest history.
  IF v_total_eligible = 0
     AND jsonb_array_length(v_prior_order_ids) = 0
     AND EXISTS (
    SELECT 1 FROM orders o WHERE o.customer_id = v_session.customer_id
  ) THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_EMAIL_MISMATCH: guest order contact email does not match the verified account email';
  END IF;

  SELECT array_agg(id) INTO v_order_ids
  FROM (
    SELECT o.id
    FROM orders o
    WHERE o.customer_id = v_session.customer_id
      AND lower(btrim(COALESCE(o.metadata ->> 'contactEmail', ''))) = lower(btrim(v_account.email))
    ORDER BY o.created_at, o.id
    LIMIT 100
    FOR UPDATE
  ) eligible;

  v_claim_count := COALESCE(array_length(v_order_ids, 1), 0);
  v_order_ids_json := COALESCE(to_jsonb(v_order_ids), '[]'::jsonb);

  IF v_claim_count > 0 THEN
    UPDATE orders o
    SET customer_id = p_account_id
    WHERE o.id = ANY(v_order_ids)
      AND o.customer_id = v_session.customer_id;
    GET DIAGNOSTICS v_update_count = ROW_COUNT;

    IF v_update_count <> v_claim_count THEN
      RAISE EXCEPTION 'GUEST_CONVERSION_CONFLICT: guest order ownership changed during claim';
    END IF;

    -- OrderItem.customerId is denormalized ownership/RLS attribution. Every
    -- catalog, quantity, price, variant, tax, and pricing-metadata field is
    -- intentionally omitted and therefore byte-for-byte preserved.
    UPDATE order_items oi
    SET customer_id = p_account_id
    WHERE oi.order_id = ANY(v_order_ids)
      AND oi.customer_id = v_session.customer_id;
  END IF;

  v_remaining := GREATEST(v_total_eligible - v_claim_count, 0);
  v_outcome := CASE WHEN v_claim_count = 0 THEN 'noop' ELSE 'succeeded' END;
  v_status := CASE WHEN v_claim_count = 0 THEN 'noop' ELSE 'claimed' END;

  INSERT INTO guest_conversion_audit (
    id, operation, outcome, account_id, identity_id,
    guest_session_id, guest_customer_id, cart_ids, order_ids, detail, correlation_id
  ) VALUES (
    v_audit_id,
    'order_claim',
    v_outcome,
    p_account_id,
    p_identity_id,
    v_session.id,
    v_session.customer_id,
    '[]'::jsonb,
    v_order_ids_json,
    jsonb_build_object(
      'claimedOrderCount', v_claim_count,
      'remainingEligibleCount', v_remaining,
      'boundedClaimLimit', 100,
      'emailEvidence', 'checkout metadata.contactEmail matched verified identity email case-insensitively'
    ),
    nullif(p_correlation_id, '')
  );

  RETURN jsonb_build_object(
    'status', v_status,
    'claimReference', v_audit_id,
    'claimedOrderIds', v_order_ids_json,
    'alreadyClaimedOrderIds', v_prior_order_ids,
    'claimedOrderCount', v_claim_count,
    'remainingEligibleCount', v_remaining,
    'boundedClaimLimit', 100
  );
END;
$$;
ALTER FUNCTION app.claim_guest_orders(TEXT, TEXT, TEXT, TEXT) OWNER TO spareparts_bootstrap;

-- ---------------------------------------------------------------------------
-- app.record_guest_conversion_failure(...)
--
-- Expected denials cannot be written inside the mutating conversion functions
-- because raising an exception correctly rolls back their transaction. The API
-- invokes this narrow audit-only function in a fresh transaction after such a
-- rollback. It revalidates the same customer boundary, resolves only the token
-- hash, stores no token/email/client payload, and cannot mutate commerce rows.
-- Unknown tokens are still durable security evidence, with null guest refs.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS app.record_guest_conversion_failure(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) CASCADE;
CREATE FUNCTION app.record_guest_conversion_failure(
  p_operation TEXT,
  p_guest_token TEXT,
  p_account_id TEXT,
  p_identity_id TEXT,
  p_reason TEXT,
  p_correlation_id TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account RECORD;
  v_session RECORD;
  v_audit_id TEXT := 'gca_' || public.generate_ulid();
BEGIN
  IF p_operation NOT IN ('cart_merge', 'order_claim') THEN
    RAISE EXCEPTION 'invalid guest conversion audit operation';
  END IF;

  IF app.current_actor_kind() IS DISTINCT FROM 'customer'
     OR nullif(current_setting('app.account_id', true), '') IS DISTINCT FROM p_account_id
     OR nullif(current_setting('app.current_customer_id', true), '') IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_FORBIDDEN: verified customer context required';
  END IF;

  SELECT a.id
  INTO v_account
  FROM "Account" a
  JOIN "Identity" i ON i.id = a."identityId"
  WHERE a.id = p_account_id
    AND a."identityId" = p_identity_id
    AND a."scopeCode" = 'customer'
    AND a."tenantId" IS NULL
    AND a."accountStatusCode" = 'active'
    AND i."lifecycleStatusCode" = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'GUEST_CONVERSION_FORBIDDEN: customer account and identity do not match an active customer account';
  END IF;

  SELECT gs.id, gs.customer_id
  INTO v_session
  FROM guest_sessions gs
  WHERE gs.token_hash = encode(digest(p_guest_token, 'sha256'), 'hex')
    AND gs.expires_at > now()
  LIMIT 1;

  INSERT INTO guest_conversion_audit (
    id, operation, outcome, account_id, identity_id,
    guest_session_id, guest_customer_id, cart_ids, order_ids,
    detail, failure_reason, correlation_id
  ) VALUES (
    v_audit_id,
    p_operation,
    'failed',
    p_account_id,
    p_identity_id,
    v_session.id,
    v_session.customer_id,
    '[]'::jsonb,
    '[]'::jsonb,
    jsonb_build_object('failureReason', p_reason),
    left(p_reason, 160),
    nullif(p_correlation_id, '')
  );

  RETURN v_audit_id;
END;
$$;
ALTER FUNCTION app.record_guest_conversion_failure(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) OWNER TO spareparts_bootstrap;

REVOKE ALL ON FUNCTION app.merge_guest_cart(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.claim_guest_orders(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.record_guest_conversion_failure(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.merge_guest_cart(TEXT, TEXT, TEXT, TEXT) TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.claim_guest_orders(TEXT, TEXT, TEXT, TEXT) TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.record_guest_conversion_failure(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO spareparts_app;

COMMIT;
