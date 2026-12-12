-- AlterTable
ALTER TABLE "staff_governance_events" ALTER COLUMN "role_code" DROP NOT NULL;

-- AlterTable
ALTER TABLE "staff_governance_events" DROP CONSTRAINT "staff_governance_events_allowed_action";

-- AlterTable
ALTER TABLE "staff_governance_events"
ADD CONSTRAINT "staff_governance_events_allowed_action"
CHECK ("action" IN (
  'assign_staff_role',
  'revoke_staff_role',
  'suspend_staff_account',
  'reactivate_staff_account',
  'revoke_staff_sessions',
  'invite_staff_account'
));
