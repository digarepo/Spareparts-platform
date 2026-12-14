-- Extend the tenant lifecycle closed set with onboarding states.
-- `pending` is the self-registration initial state; `rejected` is the final
-- state for declined applications. Both are platform-governed transitions.
ALTER TABLE "Tenant" DROP CONSTRAINT "Tenant_status_closed_set";
ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_status_closed_set"
  CHECK ("status" IN ('pending', 'active', 'suspended', 'rejected'));
