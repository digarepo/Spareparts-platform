import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  generateULID,
  type RequestContext,
  COMPLIANCE_FIELD_KEYS,
  TenantSettingsMutationResponseSchema,
  TenantSettingsSchema,
  UpdateTenantSettingsRequestSchema,
  MerchantPublicProfileSchema,
  type MerchantPublicProfile,
  type TenantSettings,
  type TenantSettingsMutationResponse,
} from '@spareparts/contracts';

import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';
import { createMediaStorage } from '../tenant-catalog/media/media-storage';

const logoStorage = createMediaStorage();

/** Tenant-owned fields readable through the settings surface. */
const TENANT_SELECT = {
  status: true,
  name: true,
  description: true,
  legalName: true,
  businessForm: true,
  tinNumber: true,
  commercialRegistrationNumber: true,
  businessLicenseNumber: true,
  licenseRenewedUntil: true,
  contactEmail: true,
  contactPhone: true,
  addressLine: true,
  city: true,
  subcity: true,
  verificationStatus: true,
  logoMediaAssetId: true,
  updatedAt: true,
} as const;

/** Nested projection resolving the active logo object key in the same read. */
const LOGO_INCLUDE = {
  logoMediaAsset: { select: { objectKey: true, status: true } },
} as const;

type TenantRow = {
  [K in keyof typeof TENANT_SELECT]: K extends 'licenseRenewedUntil' | 'updatedAt'
    ? Date | null
    : string | null;
};

/** Editable nullable string fields beyond name. */
const NULLABLE_EDITABLE_KEYS = [
  'description',
  'legalName',
  'tinNumber',
  'commercialRegistrationNumber',
  'businessLicenseNumber',
  'licenseRenewedUntil',
  'contactEmail',
  'contactPhone',
  'addressLine',
  'city',
  'subcity',
] as const;

/**
 * Tenant-owned store profile settings service.
 *
 * @remarks
 * - **Scope:** exactly one tenant boundary, forced from the verified auth
 *   context. The `Tenant` table carries no row-level security, so every
 *   query scopes explicitly by the caller's tenant id.
 * - **Ownership:** Ethiopian merchant compliance fields (legal identity,
 *   TIN, licensing, contact data) are tenant-owned and editable. The
 *   platform-governed verification status is never writable through this
 *   surface; instead, any change to a compliance field resets verification
 *   to `unverified` because previously reviewed evidence no longer matches
 *   the declared identity.
 * - **Auditability:** every successful mutation writes its audit row in the
 *   same transaction; no-op submissions are rejected as conflicts before
 *   any write so audit rows always represent real change.
 */
@Injectable()
export class TenantSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Resolves the tenant boundary strictly from the verified auth context. */
  private requireTenantId(auth: AuthContext): string {
    if (!auth.tenantId) {
      throw new ForbiddenException('A tenant scope is required for tenant settings');
    }
    return auth.tenantId;
  }

  /** Reads the tenant-owned settings state for the caller's tenant. */
  async getSettings(auth: AuthContext): Promise<TenantSettings> {
    const tenantId = this.requireTenantId(auth);
    const tenant = await this.prisma.db.tenant.findUnique({
      where: { id: tenantId },
      select: { ...TENANT_SELECT, ...LOGO_INCLUDE },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }
    return TenantSettingsSchema.parse(projectSettings(tenant, tenant.logoMediaAsset));
  }

  /**
   * Resolves the customer-visible merchant profile projection.
   *
   * @remarks Anonymous and customer storefront traffic reads business identity
   * data that Ethiopian trade practice already treats as public (TIN, license,
   * and registration numbers appear on invoices and displayed licenses).
   * Suspended tenants are not exposed; the verification outcome is included
   * because buyers use it to evaluate merchant legitimacy.
   */
  async getPublicProfile(tenantId: string): Promise<MerchantPublicProfile> {
    if (!tenantId || tenantId.length > 64) {
      throw new NotFoundException('Merchant not found');
    }
    // Anonymous storefront reads run inside the bounded public-read context
    // so RLS evaluates the tenant_public_read_active policy; without it the
    // fail-closed posture correctly yields no rows.
    const tenant = await AuthContextManager.withPublicReadContext(() =>
      this.prisma.db.tenant.findUnique({
        where: { id: tenantId },
        select: { ...TENANT_SELECT, status: true, createdAt: true, id: true },
      }),
    );
    if (!tenant || tenant.status !== 'active') {
      throw new NotFoundException('Merchant not found');
    }
    const settings = projectSettings(tenant);
    return MerchantPublicProfileSchema.parse({
      tenantId: tenant.id,
      name: settings.name,
      description: settings.description,
      legalName: settings.legalName,
      businessForm: settings.businessForm,
      tinNumber: settings.tinNumber,
      commercialRegistrationNumber: settings.commercialRegistrationNumber,
      businessLicenseNumber: settings.businessLicenseNumber,
      licenseRenewedUntil: settings.licenseRenewedUntil,
      contactEmail: settings.contactEmail,
      contactPhone: settings.contactPhone,
      addressLine: settings.addressLine,
      city: settings.city,
      subcity: settings.subcity,
      verificationStatus: settings.verificationStatus,
      memberSince: (tenant.createdAt as Date).toISOString(),
    });
  }

  /**
   * Applies a tenant-owned settings mutation with transactional audit evidence.
   */
  async updateSettings(
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<TenantSettingsMutationResponse> {
    const request = UpdateTenantSettingsRequestSchema.parse(input);
    const tenantId = this.requireTenantId(auth);
    const correlationId = requestContext.correlationId;

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;

      const current = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { ...TENANT_SELECT, verificationStatus: true },
      });
      if (!current) {
        throw new NotFoundException('Tenant not found');
      }

      const changedKeys: string[] = [];
      const beforeValues: Record<string, string | null> = {};
      const afterValues: Record<string, string | null> = {};
      const data: Record<string, string | null | Date> = {};

      const consider = (
        key: string,
        currentValue: string | null,
        requested: string | null | undefined,
      ) => {
        if (requested === undefined) return;
        const next = requested ?? null;
        if (next === currentValue) return;
        changedKeys.push(key);
        beforeValues[key] = currentValue;
        afterValues[key] = next;
        // licenseRenewedUntil is a DateTime column; the contract carries the
        // calendar date string, so persistence converts it explicitly.
        data[key] =
          key === 'licenseRenewedUntil' && next !== null
            ? (new Date(`${next}T00:00:00.000Z`) as unknown as string)
            : next;
      };

      consider('name', current.name, request.name);
      for (const key of NULLABLE_EDITABLE_KEYS) {
        consider(key, nullableValue(current, key), request[key] as string | null | undefined);
      }
      if (request.businessForm !== undefined) {
        consider('businessForm', current.businessForm ?? null, request.businessForm ?? null);
      }

      if (changedKeys.length === 0) {
        throw new ConflictException('The submitted settings match the current values');
      }

      const complianceChanged = changedKeys.some((key) =>
        (COMPLIANCE_FIELD_KEYS as readonly string[]).includes(key),
      );
      if (complianceChanged && current.verificationStatus !== 'unverified') {
        data.verificationStatus = 'unverified';
        changedKeys.push('verificationStatus');
        beforeValues.verificationStatus = current.verificationStatus;
        afterValues.verificationStatus = 'unverified';
      }

      const updated = await tx.tenant.update({
        where: { id: tenantId },
        data,
        select: { ...TENANT_SELECT, ...LOGO_INCLUDE },
      });

      const auditId = generateULID();
      await tx.tenantSettingsAudit.create({
        data: {
          id: auditId,
          tenantId,
          changedKeys,
          beforeValues,
          afterValues,
          outcome: 'success',
          actorAccountId: auth.accountId,
          actorType: 'tenant',
          reason: request.reason,
          correlationId,
        },
      });

      return TenantSettingsMutationResponseSchema.parse({
        settings: projectSettings(updated, updated.logoMediaAsset),
        auditReference: auditId,
        correlationId,
      });
    });
  }
}

function nullableValue(row: TenantRow, key: string): string | null {
  const value = (row as Record<string, unknown>)[key];
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
}

function projectSettings(
  row: TenantRow,
  logo?: { objectKey: string; status: string } | null,
): TenantSettings {
  return {
    logoUrl: logo && logo.status === 'active' ? logoStorage.readUrl(logo.objectKey) : null,
    status: row.status as TenantSettings['status'],
    name: row.name as string,
    description: (row.description as string | null) ?? null,
    legalName: (row.legalName as string | null) ?? null,
    businessForm: (row.businessForm as TenantSettings['businessForm']) ?? null,
    tinNumber: (row.tinNumber as string | null) ?? null,
    commercialRegistrationNumber: (row.commercialRegistrationNumber as string | null) ?? null,
    businessLicenseNumber: (row.businessLicenseNumber as string | null) ?? null,
    licenseRenewedUntil: nullableValue(row, 'licenseRenewedUntil'),
    contactEmail: (row.contactEmail as string | null) ?? null,
    contactPhone: (row.contactPhone as string | null) ?? null,
    addressLine: (row.addressLine as string | null) ?? null,
    city: (row.city as string | null) ?? null,
    subcity: (row.subcity as string | null) ?? null,
    verificationStatus: row.verificationStatus as TenantSettings['verificationStatus'],
    updatedAt: (row.updatedAt as Date).toISOString(),
  };
}
