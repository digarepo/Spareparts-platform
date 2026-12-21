-- RLS-95: audit-metadata empty-string GUC poisoning correction
--
-- Root cause: PostgreSQL does not truly unset custom GUCs assigned with
-- set_config(..., is_local = true). Once any transaction on a pooled
-- connection has set app.audit_metadata transaction-locally (every
-- inventory mutation does), the post-commit session value becomes the
-- empty string rather than NULL. The audit triggers in 041 and 052 then
-- evaluate ''::jsonb for later writes on that connection and the write
-- fails with "invalid input syntax for type json". In production-shaped
-- deployments any inventory mutation permanently poisons pooled
-- connections for customer cart creation, checkout, and unaudited
-- inventory writes. The defect stayed invisible locally because owner-role
-- verification paths never exercised inventory mutations before cart
-- writes in the same server process.
--
-- Correction: treat the empty state as absent in all three affected
-- trigger functions.

CREATE OR REPLACE FUNCTION create_cart_status_history()
RETURNS TRIGGER AS $$
DECLARE
    audit_reason TEXT;
    audit_initiated_by TEXT;
    audit_metadata JSONB;
    cart_status_record RECORD;
BEGIN
    -- Skip if status hasn't changed
    IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN
        RETURN NEW;
    END IF;

    -- Get audit context with fallback hierarchy
    audit_initiated_by := COALESCE(
        current_setting('app.current_identity_id', true),
        current_setting('app.current_customer_id', true),
        'system'
    );

    -- Get reason from session variable or use intelligent defaults
    audit_reason := COALESCE(
        current_setting('app.audit_reason', true),
        CASE TG_OP
            WHEN 'INSERT' THEN 'Cart created'
            WHEN 'UPDATE' THEN
                CASE
                    WHEN NEW.status = 'deleted' THEN 'Cart soft-deleted'
                    WHEN NEW.status = 'expired' THEN 'Cart expired'
                    WHEN NEW.status = 'converted' THEN 'Cart converted to order'
                    ELSE 'Cart status updated'
                END
            ELSE 'Unknown operation'
        END
    );

    -- Build comprehensive metadata with business context
    audit_metadata := jsonb_build_object(
        'operation', TG_OP,
        'timestamp', now(),
        'system', 'checkout_rls_trigger',
        'table', TG_TABLE_NAME,
        'user_agent', current_setting('app.user_agent', true),
        'ip_address', current_setting('app.ip_address', true),
        'actor_kind', app.current_actor_kind()
    );

    -- Add cart-specific business context
    IF TG_OP = 'UPDATE' THEN
        -- Get status information for business context
        SELECT "isModifiable", "isConvertible", "isDeleted"
        INTO cart_status_record
        FROM "CartStatus" WHERE code = NEW.status;

        IF FOUND THEN
            audit_metadata := audit_metadata || jsonb_build_object(
                'status_modifiable', cart_status_record."isModifiable",
                'status_convertible', cart_status_record."isConvertible",
                'status_deleted', cart_status_record."isDeleted"
            );
        END IF;

        -- Add cart statistics for analytics
        audit_metadata := audit_metadata || jsonb_build_object(
            'cart_item_count', (SELECT COUNT(*) FROM cart_items WHERE cart_id = NEW.id),
            'cart_subtotal', NEW.subtotal_amount,
            'cart_total_items', NEW.total_items
        );
    END IF;

    -- Merge application-provided metadata if available
    -- Empty string is never valid JSON and never meaningful metadata.
    -- PostgreSQL cannot truly unset a custom GUC: once any transaction on
    -- a pooled connection has set this variable transaction-locally, the
    -- post-commit session value is the empty string rather than NULL, so
    -- a bare IS NOT NULL guard poisons every later write on that
    -- connection. NULLIF treats both absent and empty states as absent.
    IF NULLIF(current_setting('app.audit_metadata', true), '') IS NOT NULL THEN
        audit_metadata := audit_metadata ||
            COALESCE(NULLIF(current_setting('app.audit_metadata', true), '')::jsonb, '{}'::jsonb);
    END IF;

    -- Insert comprehensive history record
    INSERT INTO cart_status_history (
        id,
        cart_id,
        tenant_id,
        previous_status,
        new_status,
        changed_by,
        actor_type,
        reason,
        changed_at
    ) VALUES (
        'csh_' || replace(gen_random_uuid()::text, '-', ''),
        NEW.id,
        NEW.tenant_id,
        CASE TG_OP WHEN 'UPDATE' THEN OLD.status ELSE NULL END,
        NEW.status,
        audit_initiated_by,
        COALESCE(app.current_actor_kind(), 'system'),
        audit_reason,
        now()
    );

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION create_order_status_history()
RETURNS TRIGGER AS $$
DECLARE
    audit_reason TEXT;
    audit_initiated_by TEXT;
    audit_metadata JSONB;
    order_status_record RECORD;
BEGIN
    -- Skip if status hasn't changed
    IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN
        RETURN NEW;
    END IF;

    -- Get audit context with fallback hierarchy
    audit_initiated_by := COALESCE(
        current_setting('app.current_identity_id', true),
        current_setting('app.current_customer_id', true),
        'system'
    );

    -- Get reason from session variable or use intelligent defaults
    audit_reason := COALESCE(
        current_setting('app.audit_reason', true),
        CASE TG_OP
            WHEN 'INSERT' THEN 'Order created'
            WHEN 'UPDATE' THEN
                CASE
                    WHEN NEW.status = 'confirmed' THEN 'Order confirmed by tenant'
                    WHEN NEW.status = 'shipped' THEN 'Order shipped'
                    WHEN NEW.status = 'delivered' THEN 'Order delivered'
                    WHEN NEW.status = 'cancelled' THEN 'Order cancelled'
                    WHEN NEW.status = 'failed' THEN 'Order processing failed'
                    ELSE 'Order status updated'
                END
            ELSE 'Unknown operation'
        END
    );

    -- Build comprehensive metadata with business context
    audit_metadata := jsonb_build_object(
        'operation', TG_OP,
        'timestamp', now(),
        'system', 'checkout_rls_trigger',
        'table', TG_TABLE_NAME,
        'user_agent', current_setting('app.user_agent', true),
        'ip_address', current_setting('app.ip_address', true),
        'actor_kind', app.current_actor_kind()
    );

    -- Add order-specific business context
    IF TG_OP = 'UPDATE' THEN
        -- Get status information for business context
        SELECT "isModifiable", "isTerminal", "allowsAddressUpdates"
        INTO order_status_record
        FROM "OrderStatus" WHERE code = NEW.status;

        IF FOUND THEN
            audit_metadata := audit_metadata || jsonb_build_object(
                'status_modifiable', order_status_record."isModifiable",
                'status_terminal', order_status_record."isTerminal",
                'allows_address_updates', order_status_record."allowsAddressUpdates"
            );
        END IF;

        -- Add order financial context for compliance
        audit_metadata := audit_metadata || jsonb_build_object(
            'order_total', NEW.total_amount,
            'order_item_count', (SELECT COUNT(*) FROM order_items WHERE order_id = NEW.id),
            'order_currency', NEW.currency
        );
    END IF;

    -- Merge application-provided metadata if available
    -- Empty string is never valid JSON and never meaningful metadata.
    -- PostgreSQL cannot truly unset a custom GUC: once any transaction on
    -- a pooled connection has set this variable transaction-locally, the
    -- post-commit session value is the empty string rather than NULL, so
    -- a bare IS NOT NULL guard poisons every later write on that
    -- connection. NULLIF treats both absent and empty states as absent.
    IF NULLIF(current_setting('app.audit_metadata', true), '') IS NOT NULL THEN
        audit_metadata := audit_metadata ||
            COALESCE(NULLIF(current_setting('app.audit_metadata', true), '')::jsonb, '{}'::jsonb);
    END IF;

    -- Insert comprehensive history record
    INSERT INTO order_status_history (
        id,
        order_id,
        tenant_id,
        previous_status,
        new_status,
        changed_by,
        actor_type,
        reason,
        changed_at
    ) VALUES (
        'osh_' || replace(gen_random_uuid()::text, '-', ''),
        NEW.id,
        NEW.tenant_id,
        CASE TG_OP WHEN 'UPDATE' THEN OLD.status ELSE NULL END,
        NEW.status,
        audit_initiated_by,
        COALESCE(app.current_actor_kind(), 'system'),
        audit_reason,
        now()
    );

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION create_inventory_audit_event()
RETURNS TRIGGER AS $$
DECLARE
    audit_reason TEXT;
    audit_initiated_by TEXT;
    audit_metadata JSONB;
BEGIN
    -- Only create audit events for actual data changes
    IF TG_OP = 'UPDATE' AND (
        OLD.on_hand_quantity IS NOT DISTINCT FROM NEW.on_hand_quantity AND
        OLD.reserved_quantity IS NOT DISTINCT FROM NEW.reserved_quantity AND
        OLD.allocated_quantity IS NOT DISTINCT FROM NEW.allocated_quantity AND
        OLD.is_active IS NOT DISTINCT FROM NEW.is_active AND
        OLD.is_sellable IS NOT DISTINCT FROM NEW.is_sellable
    ) THEN
        RETURN NEW;
    END IF;

    -- Get reason from session variable (set by application) or use default
    audit_reason := COALESCE(
        current_setting('app.audit_reason', true),
        CASE TG_OP
            WHEN 'INSERT' THEN 'System initialization'
            WHEN 'UPDATE' THEN 'System update'
            ELSE 'Unknown operation'
        END
    );

    -- Get initiated_by from session variable (set by application) or default
    audit_initiated_by := COALESCE(
        current_setting('app.current_identity_id', true),
        'system'
    );

    -- Build comprehensive metadata
    audit_metadata := jsonb_build_object(
        'operation', TG_OP,
        'timestamp', now(),
        'system', 'inventory_rls_trigger',
        'table', TG_TABLE_NAME,
        'user_agent', current_setting('app.user_agent', true),
        'ip_address', current_setting('app.ip_address', true)
    );

    -- Add application-provided metadata if available
    -- Empty string is never valid JSON and never meaningful metadata.
    -- PostgreSQL cannot truly unset a custom GUC: once any transaction on
    -- a pooled connection has set this variable transaction-locally, the
    -- post-commit session value is the empty string rather than NULL, so
    -- a bare IS NOT NULL guard poisons every later write on that
    -- connection. NULLIF treats both absent and empty states as absent.
    IF NULLIF(current_setting('app.audit_metadata', true), '') IS NOT NULL THEN
        audit_metadata := audit_metadata ||
            COALESCE(NULLIF(current_setting('app.audit_metadata', true), '')::jsonb, '{}'::jsonb);
    END IF;

    INSERT INTO inventory_audit_events (
        id,
        tenant_id,
        inventory_id,
        event_type,
        before_state,
        after_state,
        reason,
        initiated_by,
        metadata
    ) VALUES (
        gen_random_uuid()::text,
        NEW.tenant_id,
        NEW.id,
        CASE TG_OP
            WHEN 'INSERT' THEN 'inventory_created'
            WHEN 'UPDATE' THEN 'inventory_updated'
            ELSE 'unknown'
        END,
        CASE TG_OP
            WHEN 'UPDATE' THEN json_build_object(
                'onHand', OLD.on_hand_quantity,
                'reserved', OLD.reserved_quantity,
                'allocated', OLD.allocated_quantity,
                'available', OLD.on_hand_quantity - OLD.reserved_quantity - OLD.allocated_quantity,
                'isActive', OLD.is_active,
                'isSellable', OLD.is_sellable,
                'lowStockThreshold', OLD.low_stock_threshold
            )
            ELSE NULL
        END,
        json_build_object(
            'onHand', NEW.on_hand_quantity,
            'reserved', NEW.reserved_quantity,
            'allocated', NEW.allocated_quantity,
            'available', NEW.on_hand_quantity - NEW.reserved_quantity - NEW.allocated_quantity,
            'isActive', NEW.is_active,
            'isSellable', NEW.is_sellable,
            'lowStockThreshold', NEW.low_stock_threshold
        ),
        audit_reason,
        audit_initiated_by,
        audit_metadata
    );

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
