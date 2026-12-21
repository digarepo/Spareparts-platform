-- Allow denied-attempt security records for staff governance actions.
-- Denial events are append-only audit records of rejected administrative
-- recovery attempts; they carry no secret material by construction.
ALTER TABLE "staff_governance_events"
  DROP CONSTRAINT "staff_governance_events_allowed_action";
ALTER TABLE "staff_governance_events"
  ADD CONSTRAINT "staff_governance_events_allowed_action"
  CHECK (action = ANY (ARRAY[
    'assign_staff_role',
    'revoke_staff_role',
    'suspend_staff_account',
    'reactivate_staff_account',
    'revoke_staff_sessions',
    'invite_staff_account',
    'reset_staff_password',
    'reset_staff_mfa',
    'revoke_staff_sessions_denied',
    'reset_staff_password_denied',
    'reset_staff_mfa_denied',
    'suspend_staff_account_denied',
    'revoke_staff_role_denied'
  ]));
