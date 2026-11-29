import { z } from 'zod';

import { AccountIdSchema, RoleCodeSchema } from '../iam/shared/iam.identifiers';

/** Account lifecycle states currently surfaced for platform staff. */
export const AdminStaffAccountStatusSchema = z.enum(['active', 'suspended', 'closed']);
export type AdminStaffAccountStatus = z.infer<typeof AdminStaffAccountStatusSchema>;

/** Query-string contract for the bounded platform staff directory. */
export const AdminStaffListQuerySchema = z.object({
  q: z.string().trim().min(1).max(255).optional(),
  role: RoleCodeSchema.optional(),
  status: AdminStaffAccountStatusSchema.optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  page_size: z.coerce
    .number()
    .int()
    .refine((value) => [10, 20, 50].includes(value), {
      message: 'Expected page_size to be one of 10, 20, or 50',
    })
    .default(10),
});
export type AdminStaffListQuery = z.infer<typeof AdminStaffListQuerySchema>;

/** Minimal platform role option exposed for staff filtering and presentation. */
export const AdminStaffRoleSchema = z.object({
  code: RoleCodeSchema,
  name: z.string().min(1).max(160),
});
export type AdminStaffRole = z.infer<typeof AdminStaffRoleSchema>;

/** Platform-safe staff summary row exposed only behind `view:staff`. */
export const AdminStaffListItemSchema = z.object({
  id: AccountIdSchema,
  email: z.email().max(255),
  roles: z.array(AdminStaffRoleSchema),
  status: AdminStaffAccountStatusSchema,
  createdAt: z.iso.datetime(),
  lastLoginAt: z.iso.datetime().nullable(),
});
export type AdminStaffListItem = z.infer<typeof AdminStaffListItemSchema>;

/** Bounded paginated response contract for the platform staff directory. */
export const AdminStaffListResponseSchema = z.object({
  staff: z.array(AdminStaffListItemSchema),
  pagination: z.object({
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
  filters: z.object({
    roles: z.array(AdminStaffRoleSchema),
    statuses: z.array(AdminStaffAccountStatusSchema),
  }),
});
export type AdminStaffListResponse = z.infer<typeof AdminStaffListResponseSchema>;
