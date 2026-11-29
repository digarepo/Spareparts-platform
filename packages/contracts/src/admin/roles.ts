import { z } from 'zod';

import { PermissionCodeSchema, RoleCodeSchema } from '../iam/shared/iam.identifiers';

/** One permission granted to a platform role, with its descriptive metadata. */
export const AdminRolePermissionSchema = z.object({
  code: PermissionCodeSchema,
  action: z.string().min(1).max(80),
  description: z.string().max(500).nullable(),
});
export type AdminRolePermission = z.infer<typeof AdminRolePermissionSchema>;

/** One platform role with its permission grants and current assignment count. */
export const AdminPlatformRoleSchema = z.object({
  code: RoleCodeSchema,
  name: z.string().min(1).max(160),
  description: z.string().max(500).nullable(),
  permissions: z.array(AdminRolePermissionSchema),
  memberCount: z.number().int().nonnegative(),
});
export type AdminPlatformRole = z.infer<typeof AdminPlatformRoleSchema>;

/** Read-only platform roles and permissions matrix response. */
export const AdminRolesListResponseSchema = z.object({
  roles: z.array(AdminPlatformRoleSchema),
});
export type AdminRolesListResponse = z.infer<typeof AdminRolesListResponseSchema>;
