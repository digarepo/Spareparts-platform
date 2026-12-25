import { z } from 'zod';

/**
 * Tenant-owned store profile settings contracts.
 *
 * @remarks
 * Ethiopian merchant compliance profile: legal identity, licensing, and
 * contact fields are tenant-owned and mutation-audited, while the licensing
 * verification state is platform-governed and never writable here. Every
 * mutation requires an explicit reason and returns durable audit evidence.
 */

/** Ethiopian business forms recognized for merchant registration. */
export const BusinessFormSchema = z.enum([
  'sole_proprietor',
  'partnership',
  'private_limited_company',
  'share_company',
  'cooperative',
  'other',
]);
export type BusinessForm = z.infer<typeof BusinessFormSchema>;

/** Platform-governed licensing verification states. */
export const VerificationStatusSchema = z.enum([
  'unverified',
  'pending_review',
  'verified',
  'rejected',
]);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

const nullableTrimmed = (max: number) => z.string().trim().max(max).nullable();

/** Current tenant-owned settings state. */
export const TenantSettingsSchema = z.object({
  /**
   * Platform-governed lifecycle status. Read-only for merchants: onboarding
   * approval, suspension, and reinstatement are platform decisions.
   */
  status: z.enum(['pending', 'active', 'suspended', 'rejected']),
  /** Store display name. */
  name: z.string().min(1).max(200),
  /** Storefront description, or null when not set. */
  description: z.string().max(2000).nullable(),
  /** Registered legal business name, or null when not set. */
  legalName: z.string().max(200).nullable(),
  /** Ethiopian business form, or null when not set. */
  businessForm: BusinessFormSchema.nullable(),
  /** Taxpayer identification number, or null when not set. */
  tinNumber: z.string().max(40).nullable(),
  /** Commercial registration certificate number, or null when not set. */
  commercialRegistrationNumber: z.string().max(80).nullable(),
  /** Business license number, or null when not set. */
  businessLicenseNumber: z.string().max(80).nullable(),
  /** License renewal validity date (ISO calendar date), or null when not set. */
  licenseRenewedUntil: z.string().nullable(),
  /** Public business contact email, or null when not set. */
  contactEmail: z.string().max(320).nullable(),
  /** Public business contact phone, or null when not set. */
  contactPhone: z.string().max(32).nullable(),
  /** Physical business address line, or null when not set. */
  addressLine: z.string().max(300).nullable(),
  /** Business city, or null when not set. */
  city: z.string().max(120).nullable(),
  /** Business subcity or woreda, or null when not set. */
  subcity: z.string().max(120).nullable(),
  /** Platform-governed licensing verification state. */
  verificationStatus: VerificationStatusSchema,
  /**
   * Public read URL of the active brand logo, or null when no logo exists.
   * The dashboard falls back to brand initials in that case. Active media
   * objects are publicly readable by design; the unguessable object key is
   * the read capability.
   */
  logoUrl: z.string().nullable(),
  /** Last modification timestamp. */
  updatedAt: z.string().datetime(),
});
export type TenantSettings = z.infer<typeof TenantSettingsSchema>;

/** Compliance fields whose change resets platform verification to unverified. */
export const COMPLIANCE_FIELD_KEYS = [
  'legalName',
  'businessForm',
  'tinNumber',
  'commercialRegistrationNumber',
  'businessLicenseNumber',
  'licenseRenewedUntil',
] as const;

const editableFields = {
  name: z.string().trim().min(1).max(200).optional(),
  description: nullableTrimmed(2000).optional(),
  legalName: nullableTrimmed(200).optional(),
  businessForm: BusinessFormSchema.nullable().optional(),
  tinNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'TIN must be exactly 10 digits')
    .nullable()
    .optional(),
  commercialRegistrationNumber: nullableTrimmed(80).optional(),
  businessLicenseNumber: nullableTrimmed(80).optional(),
  licenseRenewedUntil: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the YYYY-MM-DD date format')
    .nullable()
    .optional(),
  contactEmail: z
    .string()
    .trim()
    .email('Enter a valid email address')
    .max(320)
    .nullable()
    .optional(),
  contactPhone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number')
    .nullable()
    .optional(),
  addressLine: nullableTrimmed(300).optional(),
  city: nullableTrimmed(120).optional(),
  subcity: nullableTrimmed(120).optional(),
} as const;

/** Tenant settings mutation request. At least one editable field is required. */
export const UpdateTenantSettingsRequestSchema = z
  .object({
    ...editableFields,
    /** Governance reason, minimum 10 characters, recorded in audit evidence. */
    reason: z.string().trim().min(10).max(1000),
  })
  .refine(
    (value) =>
      Object.keys(editableFields).some(
        (key) => value[key as keyof typeof editableFields] !== undefined,
      ),
    {
      message: 'At least one settings field must be provided',
    },
  );
export type UpdateTenantSettingsRequest = z.infer<typeof UpdateTenantSettingsRequestSchema>;

/** Tenant settings mutation response with truthful audit evidence. */
export const TenantSettingsMutationResponseSchema = z.object({
  settings: TenantSettingsSchema,
  /** Durable audit row identifier written transactionally with the mutation. */
  auditReference: z.string().min(1),
  /** Correlation identifier echoed through the request chain. */
  correlationId: z.string().min(1),
});
export type TenantSettingsMutationResponse = z.infer<typeof TenantSettingsMutationResponseSchema>;

/**
 * Customer-visible merchant profile projection.
 *
 * @remarks
 * Exposes the business identity, licensing, and contact data a buyer needs to
 * evaluate a merchant. Ethiopian trade practice treats TIN, license, and
 * registration numbers as public business data (they appear on invoices and
 * displayed licenses), so they are part of the customer projection; internal
 * platform governance state beyond the verification outcome is not.
 */
export const MerchantPublicProfileSchema = z.object({
  tenantId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  legalName: z.string().nullable(),
  businessForm: BusinessFormSchema.nullable(),
  tinNumber: z.string().nullable(),
  commercialRegistrationNumber: z.string().nullable(),
  businessLicenseNumber: z.string().nullable(),
  licenseRenewedUntil: z.string().nullable(),
  contactEmail: z.string().nullable(),
  contactPhone: z.string().nullable(),
  addressLine: z.string().nullable(),
  city: z.string().nullable(),
  subcity: z.string().nullable(),
  verificationStatus: VerificationStatusSchema,
  memberSince: z.string().datetime(),
});
export type MerchantPublicProfile = z.infer<typeof MerchantPublicProfileSchema>;

/** Bounded compliance document types accepted as licensing evidence. */
export const TenantComplianceDocumentTypeSchema = z.enum([
  'business_license',
  'commercial_registration',
  'tin_certificate',
]);
export type TenantComplianceDocumentType = z.infer<typeof TenantComplianceDocumentTypeSchema>;

/** Content types accepted for compliance evidence uploads. */
export const TENANT_COMPLIANCE_DOCUMENT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

/** Maximum compliance document size: 10 MB. */
export const TENANT_COMPLIANCE_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

/** Upload intent declaration for one compliance document. */
export const TenantComplianceUploadIntentInputSchema = z.object({
  documentType: TenantComplianceDocumentTypeSchema,
  fileName: z.string().trim().min(1).max(200),
  contentType: z.enum(TENANT_COMPLIANCE_DOCUMENT_TYPES),
  byteSize: z.number().int().min(1).max(TENANT_COMPLIANCE_DOCUMENT_MAX_BYTES),
  /**
   * Lowercase hex SHA-256 of the file bytes. Declaration dedupe converges
   * only identical content: equal names and sizes with different bytes are
   * different documents and must never share a row or object key.
   */
  contentSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'contentSha256 must be a lowercase hex SHA-256 digest'),
});
export type TenantComplianceUploadIntentInput = z.infer<
  typeof TenantComplianceUploadIntentInputSchema
>;

/** Direct-upload target returned for one declared intent. */
export const TenantComplianceUploadIntentResponseSchema = z.object({
  documentId: z.string().min(1),
  uploadUrl: z.string().min(1),
  uploadMethod: z.literal('PUT'),
  uploadHeaders: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
  correlationReference: z.string().min(1),
});
export type TenantComplianceUploadIntentResponse = z.infer<
  typeof TenantComplianceUploadIntentResponseSchema
>;

/**
 * Completion declaration after the bytes are stored.
 *
 * @remarks `replacesDocumentId` atomically supersedes one active document of
 * the same type inside the completion transaction: the replacement activates
 * and the replaced document leaves the active posture in one commit, so
 * evidence is never duplicated or absent.
 */
export const TenantComplianceCompleteInputSchema = z.object({
  documentId: z.string().min(1).optional(),
  replacesDocumentId: z.string().min(1).optional(),
});
export type TenantComplianceCompleteInput = z.infer<typeof TenantComplianceCompleteInputSchema>;

/** Private compliance document metadata projection. */
export const TenantComplianceDocumentSchema = z.object({
  id: z.string().min(1),
  documentType: TenantComplianceDocumentTypeSchema,
  status: z.enum(['pending_upload', 'active', 'superseded', 'deleted']),
  fileName: z.string(),
  contentType: z.string(),
  byteSize: z.number(),
  uploadedBy: z.string(),
  createdAt: z.iso.datetime(),
});
export type TenantComplianceDocument = z.infer<typeof TenantComplianceDocumentSchema>;

/** List response for a tenant's own compliance documents. */
export const TenantComplianceDocumentListResponseSchema = z.object({
  documents: z.array(TenantComplianceDocumentSchema),
});
export type TenantComplianceDocumentListResponse = z.infer<
  typeof TenantComplianceDocumentListResponseSchema
>;

/** Content types accepted for merchant brand logos. SVG is deliberately
 * excluded: it can carry active content and active media objects are
 * publicly served. */
export const TENANT_LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Brand logos are small assets; 2 MB is generous for a 512px mark. */
export const TENANT_LOGO_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Merchant logo upload intent declaration.
 *
 * @remarks The content digest makes repeated submission of the same file
 * converge on one incomplete asset instead of accumulating duplicates.
 */
export const TenantLogoUploadIntentInputSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  contentType: z.enum(TENANT_LOGO_TYPES),
  byteSize: z.number().int().min(1).max(TENANT_LOGO_MAX_BYTES),
  contentSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'contentSha256 must be a lowercase hex SHA-256 digest'),
});
export type TenantLogoUploadIntentInput = z.infer<typeof TenantLogoUploadIntentInputSchema>;

/** Signed direct-to-storage target for one logo upload intent. */
export const TenantLogoUploadIntentResponseSchema = z.object({
  assetId: z.string().min(1),
  uploadUrl: z.string().min(1),
  uploadMethod: z.literal('PUT'),
  uploadHeaders: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
  correlationReference: z.string().min(1),
});
export type TenantLogoUploadIntentResponse = z.infer<
  typeof TenantLogoUploadIntentResponseSchema
>;

/** Completion declaration after the logo bytes are stored. */
export const TenantLogoCompleteInputSchema = z.object({
  assetId: z.string().min(1),
  /** Audit reason required for every governed branding mutation. */
  reason: z.string().trim().min(3).max(500),
});
export type TenantLogoCompleteInput = z.infer<typeof TenantLogoCompleteInputSchema>;

/** Removal declaration for the current logo. */
export const TenantLogoRemoveInputSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type TenantLogoRemoveInput = z.infer<typeof TenantLogoRemoveInputSchema>;

/** Mutation receipt carrying durable audit evidence. */
export const TenantLogoMutationResponseSchema = z.object({
  logoUrl: z.string().nullable(),
  /** Null when the call replayed an already-active state without mutation. */
  auditReference: z.string().min(1).nullable(),
  correlationReference: z.string().min(1),
});
export type TenantLogoMutationResponse = z.infer<typeof TenantLogoMutationResponseSchema>;
