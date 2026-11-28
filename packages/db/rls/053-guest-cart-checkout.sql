-- RLS-53: Guest cart sessions + customer checkout policy corrections
-- Blueprints: Domain B (Data & Environment Enforcement), Domain N
--             (Cart & Order Intent), Phase-12 storefront (guest checkout)
--
-- This file does two things:
--
--   1. Guest possession model. Guest carts/orders carry a synthetic
--      customer context (`guest:<ulid>`) so the existing customer-scoped
--      RLS isolates them unchanged. Possession is proven by an opaque
--      token whose hash lives in guest_sessions; resolution happens only
--      through SECURITY DEFINER bootstrap functions under the anonymous
--      pre-auth boundary — same pattern as 033-iam-auth-bootstrap.
--
--   2. Customer checkout policy corrections. The 051 policies assumed a
--      customer request always carries a tenant context and that orders
--      are inserted by a 'system' actor the API never emits. A marketplace
--      cart spans tenants, so customer cart inserts are keyed on the
--      customer identity alone; tenant attribution stays a data property
--      validated at the application layer. Customer-initiated order
--      creation (Domain N: customers may initiate orders) is permitted
--      where customer_id matches the verified context.

-- ---------------------------------------------------------------------------
-- guest_sessions: fail-closed table, SECURITY DEFINER access only
-- ---------------------------------------------------------------------------

ALTER TABLE guest_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_sessions FORCE ROW LEVEL SECURITY;

-- SECURITY DEFINER functions still evaluate RLS as their owner, so the
-- bootstrap role needs explicit permissive policies; every other role
-- (including the table owner under FORCE) gets no path in.
DROP POLICY IF EXISTS guest_sessions_bootstrap_select ON guest_sessions;
CREATE POLICY guest_sessions_bootstrap_select ON guest_sessions
FOR SELECT TO spareparts_bootstrap USING (true);
DROP POLICY IF EXISTS guest_sessions_bootstrap_insert ON guest_sessions;
CREATE POLICY guest_sessions_bootstrap_insert ON guest_sessions
FOR INSERT TO spareparts_bootstrap WITH CHECK (true);
DROP POLICY IF EXISTS guest_sessions_bootstrap_delete ON guest_sessions;
CREATE POLICY guest_sessions_bootstrap_delete ON guest_sessions
FOR DELETE TO spareparts_bootstrap USING (true);

GRANT SELECT, INSERT, DELETE ON guest_sessions TO spareparts_bootstrap;

-- ---------------------------------------------------------------------------
-- app.create_guest_session()
-- Mints a synthetic guest customer context and an opaque possession token.
-- Returns the plaintext token exactly once; only its SHA-256 hash persists.
-- Anonymous boundary only — authenticated callers must not mint guests.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS app.create_guest_session() CASCADE;
CREATE FUNCTION app.create_guest_session()
RETURNS TABLE(
  token TEXT,
  "customerId" TEXT,
  "expiresAt" TIMESTAMP(3)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token TEXT;
  v_customer_id TEXT;
  v_expires_at TIMESTAMP(3);
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.create_guest_session is only callable within the anonymous pre-auth boundary';
  END IF;

  -- 256-bit opaque token; unguessable and URL/header safe.
  v_token := 'gst_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_customer_id := 'guest:' || gen_random_uuid()::text;
  v_expires_at := now() + interval '30 days';

  INSERT INTO guest_sessions (id, token_hash, customer_id, expires_at)
  VALUES (
    'gsess_' || gen_random_uuid()::text,
    encode(digest(v_token, 'sha256'), 'hex'),
    v_customer_id,
    v_expires_at
  );

  RETURN QUERY SELECT v_token, v_customer_id, v_expires_at;
END;
$$;
ALTER FUNCTION app.create_guest_session() OWNER TO spareparts_bootstrap;

-- ---------------------------------------------------------------------------
-- app.resolve_guest_session(p_token)
-- Resolves a possession token to its guest customer context.
-- Returns no rows for unknown or expired tokens. The token itself is the
-- credential — it grants only the customer context it was minted for.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS app.resolve_guest_session(TEXT) CASCADE;
CREATE FUNCTION app.resolve_guest_session(p_token TEXT)
RETURNS TABLE("customerId" TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF app.current_actor_kind() IS DISTINCT FROM 'anonymous' THEN
    RAISE EXCEPTION 'app.resolve_guest_session is only callable within the anonymous pre-auth boundary';
  END IF;

  RETURN QUERY
  SELECT gs.customer_id
  FROM guest_sessions gs
  WHERE gs.token_hash = encode(digest(p_token, 'sha256'), 'hex')
    AND gs.expires_at > now()
  LIMIT 1;
END;
$$;
ALTER FUNCTION app.resolve_guest_session(TEXT) OWNER TO spareparts_bootstrap;

REVOKE EXECUTE ON FUNCTION app.create_guest_session() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.resolve_guest_session(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_guest_session() TO spareparts_app;
GRANT EXECUTE ON FUNCTION app.resolve_guest_session(TEXT) TO spareparts_app;

-- ---------------------------------------------------------------------------
-- Cart policy corrections: customer carts span tenants
-- ---------------------------------------------------------------------------
-- A marketplace cart is customer-owned and may reference items from many
-- tenants (Domain N §3.3). Requiring tenant_id = app.current_tenant_id()
-- made customer cart writes impossible because customer requests carry no
-- tenant context. Tenant attribution is enforced at the application layer
-- (variant -> product -> tenant resolution); the row-level boundary for a
-- customer is the customer identity alone.

DROP POLICY IF EXISTS cart_insert ON carts;
CREATE POLICY cart_insert ON carts
FOR INSERT
WITH CHECK (
    app.current_actor_kind() = 'customer'
    AND customer_id = current_setting('app.current_customer_id', true)
);

DROP POLICY IF EXISTS cart_item_insert ON cart_items;
CREATE POLICY cart_item_insert ON cart_items
FOR INSERT
WITH CHECK (
    app.current_actor_kind() = 'customer'
    AND customer_id = current_setting('app.current_customer_id', true)
    AND cart_id IN (
        SELECT id FROM carts WHERE customer_id = current_setting('app.current_customer_id', true)
    )
);

-- ---------------------------------------------------------------------------
-- Order policy corrections: customer-initiated order creation
-- ---------------------------------------------------------------------------
-- Domain N §7: customers may initiate order creation. The previous policy
-- only allowed 'system'/'tenant' actors, but checkout executes under the
-- initiating customer's context — so every real checkout was denied.
-- Customer inserts are permitted where customer_id matches the verified
-- context; 'system' and 'tenant' paths remain for other creators.

DROP POLICY IF EXISTS order_insert ON orders;
CREATE POLICY order_insert ON orders
FOR INSERT
WITH CHECK (
    -- Customer-initiated checkout (their own orders only)
    (app.current_actor_kind() = 'customer'
     AND customer_id = current_setting('app.current_customer_id', true))
    OR
    -- System operations (background/automated order creation)
    (app.current_actor_kind() = 'system')
    OR
    -- Tenant operations (manual order creation)
    (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
);

DROP POLICY IF EXISTS order_item_insert ON order_items;
CREATE POLICY order_item_insert ON order_items
FOR INSERT
WITH CHECK (
    (app.current_actor_kind() = 'customer'
     AND customer_id = current_setting('app.current_customer_id', true)
     AND order_id IN (
        SELECT id FROM orders WHERE customer_id = current_setting('app.current_customer_id', true)
     ))
    OR
    (app.current_actor_kind() = 'system')
    OR
    (app.current_actor_kind() = 'tenant' AND tenant_id = app.current_tenant_id())
);

-- ---------------------------------------------------------------------------
-- Catalog read corrections: customers see the published catalog
-- ---------------------------------------------------------------------------
-- Cart sync/validation resolves variants and prices under the initiating
-- customer's context. An authenticated customer must see at least what an
-- anonymous storefront visitor sees; the public_read_* policies are the
-- published-only boundary and now also admit 'customer'.

DROP POLICY IF EXISTS "public_read_published_products" ON "Product";
CREATE POLICY "public_read_published_products" ON "Product"
FOR SELECT
USING (
    app.current_actor_kind() IN ('public', 'customer')
    AND status = 'published'
);

DROP POLICY IF EXISTS "public_read_taxonomy_navigation" ON "Taxonomy";
CREATE POLICY "public_read_taxonomy_navigation" ON "Taxonomy"
FOR SELECT
USING (
    app.current_actor_kind() IN ('public', 'customer', 'tenant')
);

DROP POLICY IF EXISTS "public_read_published_product_taxonomy" ON "ProductTaxonomy";
CREATE POLICY "public_read_published_product_taxonomy" ON "ProductTaxonomy"
FOR SELECT
USING (
    app.current_actor_kind() IN ('public', 'customer') AND
    EXISTS (
        SELECT 1 FROM "Product" p
        WHERE p.id = "ProductTaxonomy"."productId"
          AND p.status = 'published'
    )
);

DROP POLICY IF EXISTS "public_read_published_variants" ON "Variant";
CREATE POLICY "public_read_published_variants" ON "Variant"
FOR SELECT
USING (
    app.current_actor_kind() IN ('public', 'customer') AND
    EXISTS (
        SELECT 1 FROM "Product" p
        WHERE p.id = "Variant"."productId"
          AND p.status = 'published'
    )
);
