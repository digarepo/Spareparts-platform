-- AlterTable
ALTER TABLE "tenant_governance_flags"
ADD CONSTRAINT "tenant_governance_flags_allowed_flag"
CHECK ("flag" IN ('manual_review', 'compliance_review', 'verification_required', 'risk_watch'));

-- AlterTable
ALTER TABLE "tenant_governance_events"
ADD CONSTRAINT "tenant_governance_events_allowed_flag"
CHECK ("flag_code" IS NULL OR "flag_code" IN ('manual_review', 'compliance_review', 'verification_required', 'risk_watch'));
