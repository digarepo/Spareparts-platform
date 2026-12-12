-- Expanded tenant store profile: Ethiopian legal identity, licensing, and contact fields.
ALTER TABLE "Tenant" ADD COLUMN "legalName" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "businessForm" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "tinNumber" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "commercialRegistrationNumber" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "businessLicenseNumber" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "licenseRenewedUntil" TIMESTAMP(3);
ALTER TABLE "Tenant" ADD COLUMN "contactEmail" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "contactPhone" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "addressLine" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "city" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "subcity" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "verificationStatus" TEXT NOT NULL DEFAULT 'unverified';
