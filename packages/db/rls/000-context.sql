-- RLS Context Foundations
-- This file defines the session context conventions used by RLS policies.

-- We treat missing context as invalid and rely on policies to fail closed.

-- Convention:
-- - app.tenant_id : ID of tenant context when executing under tenant scope
-- - app.actor_kind: one of: 'platform' | 'tenant' | 'customer' | 'anonymous'

-- Helpers (optional but useful for readable policies)

create schema if not exists app;

CREATE OR REPLACE FUNCTION public.generate_ulid()
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SET search_path = pg_catalog
AS $$
DECLARE
    alphabet CONSTANT TEXT := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    payload BYTEA;
    accumulator NUMERIC := 0;
    encoded TEXT := '';
    i INTEGER;
BEGIN
    payload := decode(
        lpad(to_hex(floor(extract(epoch FROM clock_timestamp()) * 1000)::BIGINT), 12, '0')
        || substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 12)
        || substr(replace(gen_random_uuid()::TEXT, '-', ''), 1, 8),
        'hex'
    );
    FOR i IN 0..15 LOOP
        accumulator := accumulator * 256 + get_byte(payload, i);
    END LOOP;
    FOR i IN 1..26 LOOP
        encoded := substr(alphabet, mod(accumulator, 32)::INTEGER + 1, 1) || encoded;
        accumulator := trunc(accumulator / 32);
    END LOOP;
    RETURN encoded;
END;
$$;

create or replace function app.current_tenant_id()
returns text
language sql
stable
as $$
    select nullif(current_setting('app.tenant_id', true), '');
$$;

create or replace function app.current_actor_kind()
returns text
language sql
stable
as $$
    select nullif(current_setting('app.actor_kind', true), '');
$$;
