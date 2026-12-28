/**
 * Seeds the merchant review fixture: one rich auto-parts merchant, a second
 * isolated tenant, staff with different rights, and a catalog deliberately
 * scaled to exercise real pagination.
 *
 * @remarks
 * - **Scope:** explicitly confirmed local development databases only; the
 *   runner enforces the shared seed safety guards.
 * - **Data contract:** at least 61 tracked sellable variants and at least 61
 *   untracked variants on the primary tenant so Sell, tracked and untracked
 *   pagination have honest multipage datasets. Orders, payments and
 *   fulfillment records are produced through the live API flows afterward so
 *   every derived row (snapshots, events, notifications) stays invariant-
 *   correct; this seed only owns catalog, inventory and identity data.
 */
import { hash, argon2id } from 'argon2';
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Prisma, PrismaClient } from '@prisma/client';
import { SeedSafetyError } from './options';
import {
  demoCategories,
  demoVehicles,
  partArchetypes,
  type PartArchetype,
} from './demo-parts-data';
import { renderProductImage } from './demo-media-images';
import {
  intIn,
  mulberry32,
  nextId,
  pick,
  seedTaxonomies,
  skuFor,
  composeDescription,
  type SeedContext,
} from './demo-catalog';

const revision = 'lemekina-merchant-review-v1';

/** Repeat runs are no-ops once the marker tenant exists, matching fixture precedent. */
const PRIMARY_TENANT = {
  slug: 'megenagna-motor-spares',
  name: 'Megenagna Motor Spares',
  legalName: 'Megenagna Motor Spares PLC',
  ownerEmail: 'owner@megenagna.example.et',
  staffEmail: 'ops@megenagna.example.et',
  city: 'Addis Ababa',
  categories: [
    'Braking',
    'Filters',
    'Suspension',
    'Ignition',
    'Belts and Hoses',
    'Engine',
    'Cooling',
    'Electrical',
    'Lighting',
    'Wipers',
  ] as const,
};

const SECONDARY_TENANT = {
  slug: 'ayat-auto-supplies',
  name: 'Ayat Auto Supplies',
  legalName: 'Ayat Auto Supplies Enterprise',
  ownerEmail: 'owner@ayat.example.et',
  city: 'Addis Ababa',
  categories: ['Filters', 'Braking', 'Suspension'] as const,
};

/** Counts deliberately exceed the 61-row acceptance floors so seeded
 * low-stock tails never starve a page-boundary case. */
const TRACKED_PRODUCT_TARGET = 78;
const UNTRACKED_VARIANT_TARGET = 72;
const SECONDARY_PRODUCT_TARGET = 14;

export interface MerchantReviewSeedReceipt {
  tenants: number;
  staff: number;
  products: number;
  variants: number;
  trackedItems: number;
  untrackedVariants: number;
  stockMovements: number;
  reservations: number;
  partNumbers: number;
  mediaAssets: number;
  productMedia: number;
  logoAssets: number;
  skippedExisting: boolean;
}

interface TenantHandle {
  tenantId: string;
  ownerAccountId: string;
}

async function bootstrapTenant(
  tx: Prisma.TransactionClient,
  spec: {
    slug: string;
    name: string;
    legalName: string;
    ownerEmail: string;
    city: string;
  },
  passwordHash: string,
  context: SeedContext,
): Promise<TenantHandle> {
  const existingTenant = await tx.tenant.findFirst({
    where: { name: spec.name },
    select: { id: true },
  });
  if (existingTenant) {
    const account = await tx.account.findFirst({
      where: { scopeCode: 'tenant', tenantId: existingTenant.id },
      select: { id: true },
    });
    return { tenantId: existingTenant.id, ownerAccountId: account?.id ?? '' };
  }
  const tenantId = await nextId(tx);
  const identityId = await nextId(tx);
  const accountId = await nextId(tx);
  await tx.$queryRaw`
    SELECT * FROM app.bootstrap_register_tenant(
      ${tenantId}, ${spec.name}, ${identityId}, ${spec.ownerEmail}, ${passwordHash}, ${accountId}
    )
  `;
  const tin = `00${String(10000000 + Math.floor(Math.random() * 89999999))}`;
  await tx.tenant.update({
    where: { id: tenantId },
    data: {
      description: `${spec.city} automotive parts seller`,
      legalName: spec.legalName,
      businessForm: 'private_limited_company',
      tinNumber: tin,
      commercialRegistrationNumber: `CR/AA/1${String(100000 + Math.floor(Math.random() * 899999))}`,
      businessLicenseNumber: `BL/AA/2${String(100000 + Math.floor(Math.random() * 899999))}`,
      status: 'active',
      verificationStatus: 'verified',
    },
  });
  void context;
  return { tenantId, ownerAccountId: accountId };
}

/** Creates a non-owner staff member with a working password credential. */
async function seedStaffMember(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; email: string; roleCode: string; assignedBy: string },
  passwordHash: string,
  context: SeedContext,
): Promise<string> {
  const existingIdentity = await tx.identity.findFirst({
    where: { email: input.email },
    select: { id: true },
  });
  if (existingIdentity) {
    const account = await tx.account.findFirst({
      where: { identityId: existingIdentity.id, scopeCode: 'tenant', tenantId: input.tenantId },
      select: { id: true },
    });
    return account?.id ?? '';
  }
  const identityId = await nextId(tx);
  const accountId = await nextId(tx);
  await tx.identity.create({
    data: { id: identityId, email: input.email, lifecycleStatusCode: 'active' },
  });
  await tx.passwordCredential.create({
    data: { identityId, passwordHash, algorithm: 'argon2id' },
  });
  await tx.account.create({
    data: {
      id: accountId,
      identityId,
      scopeCode: 'tenant',
      tenantId: input.tenantId,
      accountStatusCode: 'active',
    },
  });
  await tx.accountRole.create({
    data: {
      id: await nextId(tx),
      accountId,
      roleCode: input.roleCode,
      assignedBy: input.assignedBy,
      reason: context.reason,
    },
  });
  return accountId;
}

/** Normalizes to the canonical comparison form used by part-number search. */
function normalizePart(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

interface SeedProductResult {
  productId: string;
  tenantId: string;
  sku: string;
  brand: string;
  arch: PartArchetype;
}

async function seedProduct(
  tx: Prisma.TransactionClient,
  input: {
    tenant: TenantHandle;
    tenantSlug: string;
    arch: PartArchetype;
    brand: string;
    vehicleId: string;
    nameOverride?: string;
    tracked: 'sellable' | 'low' | 'untracked' | 'held';
    publish: 'published' | 'draft';
    extraVariants?: number;
    taxonomyIds: Map<string, string>;
    rand: () => number;
  },
  context: SeedContext,
  counts: MerchantReviewSeedReceipt,
): Promise<SeedProductResult> {
  const { rand } = input;
  const productId = await nextId(tx);
  const vehicle = demoVehicles.find((candidate) => candidate.id === input.vehicleId);
  const sku = skuFor(input.arch, input.brand, rand);
  const name =
    input.nameOverride ??
    `${input.brand} ${input.arch.partType} for ${vehicle ? `${vehicle.make} ${vehicle.model} ${vehicle.generation}` : 'multiple vehicles'}`;
  const price = intIn(rand, input.arch.priceBand);

  await tx.product.create({
    data: {
      id: productId,
      tenantId: input.tenant.tenantId,
      name,
      slug: `${input.tenantSlug}-${sku.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${productId.slice(-6).toLowerCase()}`,
      status: 'draft',
      description: composeDescription(input.arch, input.brand, input.vehicleId),
    },
  });
  counts.products++;

  const variantCount = 1 + (input.extraVariants ?? 0);
  for (let index = 0; index < variantCount; index++) {
    const variantId = await nextId(tx);
    const variantSku = index === 0 ? sku : `${sku}-${String.fromCharCode(66 + index)}`;
    await tx.variant.create({
      data: {
        id: variantId,
        tenantId: input.tenant.tenantId,
        productId,
        sku: variantSku,
        name: index === 0 ? 'Standard' : index === 1 ? 'Heavy duty' : `Option ${index + 1}`,
        attributes: { price, demoSeed: revision },
      },
    });
    counts.variants++;

    if (input.tracked !== 'untracked' && index === 0) {
      const inventoryId = await nextId(tx);
      const stock =
        input.tracked === 'low'
          ? intIn(rand, [0, 3])
          : intIn(rand, input.arch.stockBand);
      const reserved = input.tracked === 'held' ? Math.min(2, stock) : 0;
      const allocated = input.tracked === 'held' && stock > reserved ? 1 : 0;
      await tx.inventoryItem.create({
        data: {
          id: inventoryId,
          tenantId: input.tenant.tenantId,
          catalogVariantId: variantId,
          onHandQuantity: stock,
          reservedQuantity: reserved,
          allocatedQuantity: allocated,
          isActive: true,
          isSellable: true,
          source: revision,
        },
      });
      counts.trackedItems++;
      if (stock > 0) {
        await tx.stockMovement.create({
          data: {
            id: await nextId(tx),
            tenantId: input.tenant.tenantId,
            inventoryId,
            movementType: 'increase',
            quantity: stock,
            initiatedBy: context.operator,
            reason: context.reason,
          },
        });
        counts.stockMovements++;
      }
    } else if (index === 0) {
      counts.untrackedVariants++;
    }

    // OEM and interchange numbers on roughly half the variants so part-number
    // search has realistic normalized and punctuated forms to resolve.
    if (rand() < 0.5) {
      const oemValue = `${String(10000 + Math.floor(rand() * 89999))}-${String(100 + Math.floor(rand() * 899))}${String.fromCharCode(65 + Math.floor(rand() * 26))}`;
      await tx.partNumber.create({
        data: {
          id: await nextId(tx),
          tenantId: input.tenant.tenantId,
          productId,
          variantId,
          kind: 'oem',
          value: oemValue,
          normalizedValue: normalizePart(oemValue),
        },
      });
      counts.partNumbers++;
      if (rand() < 0.4) {
        const altValue = `${input.brand.slice(0, 3).toUpperCase()}${String(100000 + Math.floor(rand() * 899999))}`;
        await tx.partNumber.create({
          data: {
            id: await nextId(tx),
            tenantId: input.tenant.tenantId,
            productId,
            variantId,
            kind: 'interchange',
            value: altValue,
            normalizedValue: normalizePart(altValue),
          },
        });
        counts.partNumbers++;
      }
    }
  }

  const taxonomyId = input.taxonomyIds.get(input.arch.category);
  if (taxonomyId) {
    await tx.productTaxonomy.create({
      data: { productId, taxonomyId, tenantId: input.tenant.tenantId },
    });
    await tx.productTaxonomyHistory.create({
      data: {
        id: await nextId(tx),
        productId,
        taxonomyId,
        tenantId: input.tenant.tenantId,
        action: 'assign',
        changedBy: context.operator,
        actorType: 'system',
        reason: context.reason,
      },
    });
  }

  if (input.publish === 'published') {
    const jitterSeconds = (productId.charCodeAt(0) * 7919 + productId.charCodeAt(5) * 131) % 2592000;
    await tx.product.update({
      where: { id: productId },
      data: { status: 'published', publishedAt: new Date(Date.now() - jitterSeconds * 1000) },
    });
    await tx.productStatusHistory.create({
      data: {
        id: await nextId(tx),
        productId,
        tenantId: input.tenant.tenantId,
        previousStatus: 'draft',
        newStatus: 'published',
        changedBy: context.operator,
        actorType: 'system',
        reason: context.reason,
      },
    });
  }

  const edgeVehicles = new Set<string>([input.vehicleId]);
  for (const extra of input.arch.vehicles) {
    if (edgeVehicles.size >= Math.min(3, input.arch.vehicles.length)) break;
    if (rand() < 0.6) edgeVehicles.add(extra);
  }
  for (const edgeVehicleId of edgeVehicles) {
    await tx.fitmentEdge.create({
      data: {
        id: await nextId(tx),
        tenantId: input.tenant.tenantId,
        productId,
        vehicleId: edgeVehicleId,
        kind: 'fit',
        yearStart: null,
        yearEnd: null,
        source: 'merchant',
        assertedBy: context.operator,
        note: 'Review fixture declaration for local development; not verified merchant evidence.',
      },
    });
  }

  return { productId, tenantId: input.tenant.tenantId, sku, brand: input.brand, arch: input.arch };
}

/**
 * Seeds the merchant review fixture set.
 *
 * @param db - Privileged seed client (the seed principal owns fixture data).
 * @param options - Operator attribution and the merchant password.
 * @returns Counts for the receipt log.
 */
export async function seedMerchantReview(
  db: PrismaClient,
  options: { operator: string; merchantPassword: string; staffPassword: string },
): Promise<MerchantReviewSeedReceipt> {
  const context: SeedContext = {
    operator: options.operator,
    reason:
      'Merchant review fixture seeding for local development acceptance; not commercial activity',
  };
  const marker = await db.tenant.findFirst({ where: { name: PRIMARY_TENANT.name } });
  const counts: MerchantReviewSeedReceipt = {
    tenants: 0,
    staff: 0,
    products: 0,
    variants: 0,
    trackedItems: 0,
    untrackedVariants: 0,
    stockMovements: 0,
    reservations: 0,
    partNumbers: 0,
    mediaAssets: 0,
    productMedia: 0,
    logoAssets: 0,
    skippedExisting: Boolean(marker),
  };
  if (marker) return counts;

  const passwordHash = await hash(options.merchantPassword, { type: argon2id });
  const staffPasswordHash = await hash(options.staffPassword, { type: argon2id });

  const seededProducts: SeedProductResult[] = [];

  await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`
      SELECT set_config('app.current_identity_id', ${context.operator}, true),
             set_config('app.audit_reason', ${context.reason}, true),
             set_config('app.audit_metadata', ${JSON.stringify({ fixture: revision })}, true)
    `;
      await tx.$executeRaw`SELECT set_config('app.actor_kind', 'anonymous', true)`;
      const taxonomyIds = await seedTaxonomies(tx, context);

      // Vehicle reference rows the fitment edges and product names draw from;
      // the fixtures path owns them elsewhere, this seed stands alone.
      for (const vehicle of demoVehicles) {
        const existing = await tx.vehicle.findUnique({ where: { id: vehicle.id } });
        if (existing) continue;
        await tx.vehicle.create({
          data: {
            id: vehicle.id,
            make: vehicle.make,
            model: vehicle.model,
            generation: vehicle.generation,
            yearStart: vehicle.yearStart,
            yearEnd: vehicle.yearEnd ?? 2100,
          },
        });
      }

      const primary = await bootstrapTenant(tx, PRIMARY_TENANT, passwordHash, context);
      const secondary = await bootstrapTenant(tx, SECONDARY_TENANT, passwordHash, context);
      counts.tenants += 2;

      const staffAccountId = await seedStaffMember(
        tx,
        {
          tenantId: primary.tenantId,
          email: PRIMARY_TENANT.staffEmail,
          roleCode: 'tenant_operations',
          assignedBy: primary.ownerAccountId,
        },
        staffPasswordHash,
        context,
      );
      if (staffAccountId) counts.staff += 1;

      // Primary catalog: tracked sellable first so pagination floors are met,
      // then untracked variants awaiting initialization, then a handful of
      // drafts and multi-variant products for workflow realism.
      const rand = mulberry32(0x1eaf04);
      const archetypePool = partArchetypes.filter((arch) =>
        (PRIMARY_TENANT.categories as readonly string[]).includes(arch.category),
      );
      if (archetypePool.length === 0) {
        throw new SeedSafetyError('No archetypes match the primary merchant categories.');
      }

      const plan: { tracked: 'sellable' | 'low' | 'untracked' | 'held'; count: number }[] = [
        { tracked: 'sellable', count: TRACKED_PRODUCT_TARGET - 12 },
        { tracked: 'low', count: 8 },
        { tracked: 'held', count: 4 },
        { tracked: 'untracked', count: UNTRACKED_VARIANT_TARGET },
      ];
      let longNameBudget = 6;
      for (const step of plan) {
        for (let i = 0; i < step.count; i++) {
          const arch = pick(rand, archetypePool);
          const brand = pick(rand, arch.brands);
          const vehicleId = pick(rand, arch.vehicles);
          let nameOverride: string | undefined;
          if (longNameBudget > 0 && rand() < 0.06) {
            longNameBudget--;
            const vehicle = demoVehicles.find((candidate) => candidate.id === vehicleId);
            nameOverride = `${brand} ${arch.partType} genuine original equipment manufacturer specification assembly for ${vehicle?.make ?? ''} ${vehicle?.model ?? ''} ${vehicle?.generation ?? ''} and compatible regional market variants`.trim();
          }
          const result = await seedProduct(
            tx,
            {
              tenant: primary,
              tenantSlug: PRIMARY_TENANT.slug,
              arch,
              brand,
              vehicleId,
              nameOverride,
              tracked: step.tracked,
              publish: 'published',
              taxonomyIds,
              rand,
            },
            context,
            counts,
          );
          if (step.tracked !== 'untracked') seededProducts.push(result);
        }
      }

      // Draft products for the publishing-readiness surface.
      for (let i = 0; i < 3; i++) {
        const arch = pick(rand, archetypePool);
        await seedProduct(
          tx,
          {
            tenant: primary,
            tenantSlug: PRIMARY_TENANT.slug,
            arch,
            brand: pick(rand, arch.brands),
            vehicleId: pick(rand, arch.vehicles),
            tracked: 'untracked',
            publish: 'draft',
            taxonomyIds,
            rand,
          },
          context,
          counts,
        );
      }

      // Multi-variant products on the primary tenant.
      for (let i = 0; i < 3; i++) {
        const arch = pick(rand, archetypePool);
        await seedProduct(
          tx,
          {
            tenant: primary,
            tenantSlug: PRIMARY_TENANT.slug,
            arch,
            brand: pick(rand, arch.brands),
            vehicleId: pick(rand, arch.vehicles),
            tracked: 'sellable',
            publish: 'published',
            extraVariants: 2,
            taxonomyIds,
            rand,
          },
          context,
          counts,
        );
      }

      // Secondary tenant: a smaller assortment, entirely isolated.
      const secondaryPool = partArchetypes.filter((arch) =>
        (SECONDARY_TENANT.categories as readonly string[]).includes(arch.category),
      );
      for (let i = 0; i < SECONDARY_PRODUCT_TARGET; i++) {
        const arch = pick(rand, secondaryPool);
        await seedProduct(
          tx,
          {
            tenant: secondary,
            tenantSlug: SECONDARY_TENANT.slug,
            arch,
            brand: pick(rand, arch.brands),
            vehicleId: pick(rand, arch.vehicles),
            tracked: i < 10 ? 'sellable' : 'untracked',
            publish: 'published',
            taxonomyIds,
            rand,
          },
          context,
          counts,
        );
      }

    },
    { timeout: 180000, maxWait: 180000 },
  );

  // Media pass: rendered illustrations for roughly 40% of tracked products,
  // plus the store logo the settings surface reads.
  const mediaRoot =
    process.env.MEDIA_STORAGE_ROOT ?? join(__dirname, '../../../../apps/api/.data/media');
  const primaryTenant = await db.tenant.findFirstOrThrow({
    where: { name: PRIMARY_TENANT.name },
    select: { id: true },
  });
  await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`
      SELECT set_config('app.current_identity_id', ${context.operator}, true),
             set_config('app.audit_reason', ${context.reason}, true),
             set_config('app.audit_metadata', ${JSON.stringify({ fixture: revision, stage: 'media' })}, true)
    `;

      // Store logo.
      const logoAssetId = await nextId(tx);
      const logoKey = `tenant/${primaryTenant.id}/${logoAssetId}`;
      const logoPng = renderProductImage(`${PRIMARY_TENANT.slug}-logo`, 'bearing');
      const logoPath = join(mediaRoot, ...logoKey.split('/'));
      mkdirSync(join(mediaRoot, 'tenant', primaryTenant.id), { recursive: true });
      if (!existsSync(logoPath)) writeFileSync(logoPath, logoPng);
      await tx.mediaAsset.create({
        data: {
          id: logoAssetId,
          tenantId: primaryTenant.id,
          kind: 'image',
          status: 'active',
          contentType: 'image/png',
          byteSize: BigInt(statSync(logoPath).size),
          objectKey: logoKey,
          altText: `${PRIMARY_TENANT.name} store logo`,
          widthPx: 640,
          heightPx: 640,
          createdBy: primaryTenant.id,
        },
      });
      await tx.tenant.update({
        where: { id: primaryTenant.id },
        data: { logoMediaAssetId: logoAssetId },
      });
      counts.logoAssets++;

      const imageRand = mulberry32(0x5eed01);
      for (const product of seededProducts) {
        if (imageRand() >= 0.4) continue;
        const imageCount = 1 + Math.floor(imageRand() * 2);
        for (let index = 0; index < imageCount; index++) {
          const assetId = await nextId(tx);
          const objectKey = `tenant/${product.tenantId}/${assetId}`;
          const png = renderProductImage(`${product.sku}-${index}`, product.arch.shape);
          const filePath = join(mediaRoot, ...objectKey.split('/'));
          mkdirSync(join(mediaRoot, 'tenant', product.tenantId), { recursive: true });
          if (!existsSync(filePath)) writeFileSync(filePath, png);
          const altText = `${product.brand} ${product.arch.partType} illustration, view ${index + 1}`;
          await tx.mediaAsset.create({
            data: {
              id: assetId,
              tenantId: product.tenantId,
              kind: 'image',
              status: 'active',
              contentType: 'image/png',
              byteSize: BigInt(statSync(filePath).size),
              objectKey,
              altText,
              widthPx: 640,
              heightPx: 640,
              createdBy: product.tenantId,
            },
          });
          await tx.productMedia.create({
            data: {
              id: await nextId(tx),
              tenantId: product.tenantId,
              productId: product.productId,
              mediaAssetId: assetId,
              position: index,
              altText,
            },
          });
          counts.mediaAssets++;
          counts.productMedia++;
        }
      }
    },
    { timeout: 180000, maxWait: 180000 },
  );

  return counts;
}
