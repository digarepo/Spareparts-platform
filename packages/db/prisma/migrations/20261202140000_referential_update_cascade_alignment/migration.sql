-- Align manually corrected lifecycle and scoped-RBAC foreign keys with the Prisma relation contract.
ALTER TABLE "RolePermission" DROP CONSTRAINT "RolePermission_permissionCode_permissionScopeCode_fkey";
ALTER TABLE "mfa_enrollments" DROP CONSTRAINT "mfa_enrollments_identity_id_fkey";
ALTER TABLE "mfa_recovery_codes" DROP CONSTRAINT "mfa_recovery_codes_identity_id_fkey";
ALTER TABLE "staff_invitation_tokens" DROP CONSTRAINT "staff_invitation_tokens_identity_id_fkey";

ALTER TABLE "mfa_enrollments" ADD CONSTRAINT "mfa_enrollments_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "Identity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "Identity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staff_invitation_tokens" ADD CONSTRAINT "staff_invitation_tokens_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "Identity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_permissionCode_permissionScopeCode_fkey" FOREIGN KEY ("permissionCode", "permissionScopeCode") REFERENCES "Permission"("code", "scopeCode") ON DELETE RESTRICT ON UPDATE CASCADE;
