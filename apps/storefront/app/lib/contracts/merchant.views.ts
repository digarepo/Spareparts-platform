import { z } from 'zod';

/**
 * Customer-visible merchant profile view contracts.
 *
 * @remarks Mirrors the API `MerchantPublicProfileSchema` projection. The
 * storefront never receives fields outside this boundary; unknown additional
 * data is stripped at parse time rather than displayed.
 */
export const MerchantProfileViewSchema = z.object({
  tenantId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  legalName: z.string().nullable(),
  businessForm: z
    .enum([
      'sole_proprietor',
      'partnership',
      'private_limited_company',
      'share_company',
      'cooperative',
      'other',
    ])
    .nullable(),
  tinNumber: z.string().nullable(),
  commercialRegistrationNumber: z.string().nullable(),
  businessLicenseNumber: z.string().nullable(),
  licenseRenewedUntil: z.string().nullable(),
  contactEmail: z.string().nullable(),
  contactPhone: z.string().nullable(),
  addressLine: z.string().nullable(),
  city: z.string().nullable(),
  subcity: z.string().nullable(),
  verificationStatus: z.enum(['unverified', 'pending_review', 'verified', 'rejected']),
  memberSince: z.string().datetime(),
});
export type MerchantProfileView = z.infer<typeof MerchantProfileViewSchema>;
