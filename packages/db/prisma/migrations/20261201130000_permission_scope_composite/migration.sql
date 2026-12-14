-- Permission identity becomes composite (code, scopeCode) so the same
-- permission code can exist independently per scope. Industry-standard
-- scoped RBAC: a permission means a surface within a scope, and scope
-- boundaries stay explicit in enforcement queries.

ALTER TABLE "RolePermission" DROP CONSTRAINT "RolePermission_permissionCode_fkey";

ALTER TABLE "RolePermission" ADD COLUMN "permissionScopeCode" text;

UPDATE "RolePermission" rp
SET "permissionScopeCode" = p."scopeCode"
FROM "Permission" p
WHERE p.code = rp."permissionCode";

ALTER TABLE "RolePermission" ALTER COLUMN "permissionScopeCode" SET NOT NULL;

ALTER TABLE "Permission" DROP CONSTRAINT "Permission_pkey";
ALTER TABLE "Permission" ADD CONSTRAINT "Permission_pkey" PRIMARY KEY (code, "scopeCode");

DROP INDEX "RolePermission_roleCode_permissionCode_key";
CREATE UNIQUE INDEX "RolePermission_roleCode_permissionCode_permissionScopeCode_key"
  ON "RolePermission" ("roleCode", "permissionCode", "permissionScopeCode");

ALTER TABLE "RolePermission"
  ADD CONSTRAINT "RolePermission_permissionCode_permissionScopeCode_fkey"
  FOREIGN KEY ("permissionCode", "permissionScopeCode")
  REFERENCES "Permission" (code, "scopeCode");
