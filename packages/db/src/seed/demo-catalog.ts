/**
 * Demonstration marketplace catalog seeding for local development review.
 *
 * @remarks
 * - Scope: confirmed local development databases only, never production.
 * - Everything written here is synthetic demonstration data carrying explicit
 *   development attribution; no commercial history is fabricated: there are
 *   no orders, carts, payments, or sales, only opening inventory attributed
 *   to the seed operator.
 * - Tenants are bootstrapped through the real SECURITY DEFINER registration
 *   function and their lifecycle approvals are recorded as governance events
 *   attributed to the seed operator, mirroring what platform approval writes.
 */
import { hash, argon2id } from 'argon2';
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Prisma, PrismaClient } from '@prisma/client';
import { SeedSafetyError } from './options';
import {
  demoCategories,
  demoTenants,
  demoVehicles,
  partArchetypes,
  type PartArchetype,
} from './demo-parts-data';
import { renderProductImage } from './demo-media-images';

const revision = 'spareparts-demo-catalog-v1';

/** Small deterministic PRNG so repeat runs and diffs are stable. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)]!;
}

export function intIn(rand: () => number, [lo, hi]: [number, number]): number {
  return lo + Math.floor(rand() * (hi - lo + 1));
}

export function skuFor(arch: PartArchetype, brand: string, rand: () => number): string {
  const digits = () => String(1000 + Math.floor(rand() * 9000));
  return arch.skuPattern
    .replace('{b}', brand.slice(0, 1).toUpperCase())
    .replace(/####/g, digits())
    .replace(/###/g, String(100 + Math.floor(rand() * 900)));
}

export function vehicleLabel(vehicleId: string): string {
  const vehicle = demoVehicles.find((candidate) => candidate.id === vehicleId);
  if (!vehicle) return '';
  const years = vehicle.yearEnd
    ? `${vehicle.yearStart} to ${vehicle.yearEnd}`
    : `${vehicle.yearStart} onwards`;
  return `${vehicle.make} ${vehicle.model} ${vehicle.generation} (${years})`;
}

export function composeDescription(arch: PartArchetype, brand: string, vehicleId: string): string {
  const lines = [
    `${brand} ${arch.partType} for ${vehicleLabel(vehicleId)}.`,
    '',
    ...arch.specs.map((spec) => `- ${spec}`),
    '',
    `Genuine ${brand} aftermarket part supplied with standard fitment verification against the listed application. Confirm the part number against your vehicle before ordering.`,
  ];
  return lines.join('\n');
}

export interface SeedContext {
  operator: string;
  reason: string;
}

export async function nextId(tx: Prisma.TransactionClient): Promise<string> {
  const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT public.generate_ulid() AS id`;
  if (!row) throw new SeedSafetyError('Database ULID bootstrap is required before demo seeding.');
  return row.id;
}

export async function seedTaxonomies(
  tx: Prisma.TransactionClient,
  context: SeedContext,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const existing = await tx.taxonomy.findMany({
    where: { isPlatformOwned: true, deletedAt: null },
    select: { id: true, label: true, parentId: true },
  });
  let root = existing.find((row) => row.label === 'Auto parts' && !row.parentId);
  if (!root) {
    const id = await nextId(tx);
    await tx.taxonomy.create({
      data: {
        id,
        label: 'Auto parts',
        isPlatformOwned: true,
        sortOrder: 0,
        metadata: { demoSeed: revision, seededBy: context.operator },
      },
    });
    root = { id, label: 'Auto parts', parentId: null };
  }
  for (const [index, category] of demoCategories.entries()) {
    const found = existing.find((row) => row.label === category && row.parentId === root!.id);
    if (found) {
      ids.set(category, found.id);
      continue;
    }
    const id = await nextId(tx);
    await tx.taxonomy.create({
      data: {
        id,
        label: category,
        parentId: root.id,
        isPlatformOwned: true,
        sortOrder: index + 1,
        metadata: { demoSeed: revision, seededBy: context.operator },
      },
    });
    ids.set(category, id);
  }
  return ids;
}

interface TenantSeedResult {
  tenantId: string;
  accountId: string;
  created: boolean;
}

async function seedTenants(
  tx: Prisma.TransactionClient,
  context: SeedContext,
  merchantPassword: string,
): Promise<Map<string, TenantSeedResult>> {
  const results = new Map<string, TenantSeedResult>();
  const passwordHash = await hash(merchantPassword, { type: argon2id });
  await tx.$executeRaw`SELECT set_config('app.actor_kind', 'anonymous', true)`;

  for (const tenant of demoTenants) {
    const existingTenant = await tx.tenant.findFirst({
      where: { name: tenant.name },
      select: { id: true },
    });
    const existingAccount = existingTenant
      ? await tx.account.findFirst({
          where: { scopeCode: 'tenant', tenantId: existingTenant.id },
          select: { id: true, tenantId: true },
        })
      : null;
    if (existingAccount) {
      results.set(tenant.slug, {
        tenantId: existingAccount.tenantId!,
        accountId: existingAccount.id,
        created: false,
      });
      continue;
    }
    const tenantId = await nextId(tx);
    const identityId = await nextId(tx);
    const accountId = await nextId(tx);
    await tx.$queryRaw`
      SELECT * FROM app.bootstrap_register_tenant(
        ${tenantId}, ${tenant.name}, ${identityId}, ${tenant.ownerEmail}, ${passwordHash}, ${accountId}
      )
    `;
    // Completed registration: licensing and identity data a compliant
    // merchant declares during onboarding.
    const tin = `00${String(10000000 + Math.floor(Math.random() * 89999999))}`;
    await tx.tenant.update({
      where: { id: tenantId },
      data: {
        description: `${tenant.city} automotive parts seller`,
        legalName: tenant.legalName,
        businessForm: 'private_limited_company',
        tinNumber: tin,
        commercialRegistrationNumber: `CR/AA/1${String(100000 + Math.floor(Math.random() * 899999))}`,
        businessLicenseNumber: `BL/AA/2${String(100000 + Math.floor(Math.random() * 899999))}`,
      },
    });
    if (tenant.approved) {
      await tx.tenant.update({
        where: { id: tenantId },
        data: { status: 'active', verificationStatus: 'verified' },
      });
    }
    const platformActor = await tx.account.findFirst({
      where: { scopeCode: 'platform' },
      select: { id: true },
    });
    await tx.tenantGovernanceEvent.create({
      data: {
        id: await nextId(tx),
        tenantId,
        actorAccountId: platformActor?.id ?? accountId,
        action: tenant.approved ? 'status_change' : 'registration',
        previousStatus: 'pending',
        nextStatus: tenant.approved ? 'active' : 'pending',
        reason: tenant.approved
          ? 'Demonstration marketplace onboarding approved for local development review; not a compliance decision'
          : 'Demonstration registration awaiting platform review for local development workflow testing',
        correlationId: await nextId(tx),
      },
    });
    results.set(tenant.slug, { tenantId, accountId, created: true });
  }
  await tx.$executeRaw`SELECT set_config('app.actor_kind', 'operator', true)`;
  return results;
}

interface DemoProduct {
  productId: string;
  variantId: string;
  tenantId: string;
  sku: string;
  name: string;
  arch: PartArchetype;
  brand: string;
  vehicleId: string;
  price: number;
}

export interface DemoSeedReceipt {
  tenants: number;
  products: number;
  variants: number;
  inventoryItems: number;
  stockMovements: number;
  inventoryAuditEvents: number;
  classifications: number;
  classificationChanges: number;
  statusChanges: number;
  fitmentEdges: number;
  mediaAssets: number;
  productMedia: number;
  skippedExisting: boolean;
}

/**
 * Seeds the demonstration marketplace. Repeat runs are no-ops once the
 * marker tenant assortment exists, matching the fixture idempotency posture.
 */
export async function seedDemoMarketplace(
  db: PrismaClient,
  options: { operator: string; merchantPassword: string },
): Promise<DemoSeedReceipt> {
  const context: SeedContext = {
    operator: options.operator,
    reason:
      'Demonstration marketplace seeding for local development review; not commercial activity',
  };
  const marker = await db.tenant.findFirst({ where: { name: demoTenants[0]!.name } });
  const counts: DemoSeedReceipt = {
    tenants: 0,
    products: 0,
    variants: 0,
    inventoryItems: 0,
    stockMovements: 0,
    classifications: 0,
    classificationChanges: 0,
    inventoryAuditEvents: 0,
    statusChanges: 0,
    fitmentEdges: 0,
    mediaAssets: 0,
    productMedia: 0,
    skippedExisting: Boolean(marker),
  };

  const products = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`
      SELECT set_config('app.current_identity_id', ${context.operator}, true),
             set_config('app.audit_reason', ${context.reason}, true),
             set_config('app.audit_metadata', ${JSON.stringify({ demoSeed: revision })}, true)
    `;
      const taxonomyIds = await seedTaxonomies(tx, context);
      const tenantResults = await seedTenants(tx, context, options.merchantPassword);
      const seeded: DemoProduct[] = [];

      for (const tenant of demoTenants) {
        const result = tenantResults.get(tenant.slug)!;
        if (!result.created || !tenant.approved) continue;
        counts.tenants++;
        const rand = mulberry32(tenant.slug.length * 7919 + tenant.slug.charCodeAt(0) * 131);
        const archetypePool = partArchetypes.filter((arch) =>
          tenant.categories.includes(arch.category),
        );
        if (archetypePool.length === 0) continue;

        const usedKeys = new Set<string>();
        let produced = 0;
        let guard = 0;
        while (produced < tenant.productCount && guard < tenant.productCount * 20) {
          guard++;
          const arch = pick(rand, archetypePool);
          const brand = pick(rand, arch.brands);
          const vehicleId = pick(rand, arch.vehicles);
          const key = `${arch.partType}|${brand}|${vehicleId}`;
          if (usedKeys.has(key) && rand() < 0.85) continue;
          usedKeys.add(key);

          const productId = await nextId(tx);
          const variantId = await nextId(tx);
          const inventoryId = await nextId(tx);
          const sku = skuFor(arch, brand, rand);
          const vehicle = demoVehicles.find((candidate) => candidate.id === vehicleId)!;
          const side = arch.partType.includes('Front') || arch.partType.includes('Rear') ? '' : '';
          const name = `${brand} ${arch.partType} for ${vehicle.make} ${vehicle.model} ${vehicle.generation}${side}`;
          const price = intIn(rand, arch.priceBand);
          // Deliberate low-stock tail so restocking workflows have honest cases.
          const stock = rand() < 0.2 ? intIn(rand, [0, 3]) : intIn(rand, arch.stockBand);

          await tx.product.create({
            data: {
              id: productId,
              tenantId: result.tenantId,
              name,
              slug: `${tenant.slug}-${sku.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
              status: 'draft',
              description: composeDescription(arch, brand, vehicleId),
            },
          });
          await tx.variant.create({
            data: {
              id: variantId,
              tenantId: result.tenantId,
              productId,
              sku,
              name: 'Standard',
              attributes: { price, demoSeed: revision },
            },
          });
          await tx.inventoryItem.create({
            data: {
              id: inventoryId,
              tenantId: result.tenantId,
              catalogVariantId: variantId,
              onHandQuantity: stock,
              isActive: true,
              isSellable: true,
              source: revision,
            },
          });
          if (stock > 0) {
            await tx.stockMovement.create({
              data: {
                id: await nextId(tx),
                tenantId: result.tenantId,
                inventoryId,
                movementType: 'increase',
                quantity: stock,
                initiatedBy: context.operator,
                reason: context.reason,
              },
            });
            counts.stockMovements++;
          }
          const taxonomyId = taxonomyIds.get(arch.category);
          if (taxonomyId) {
            await tx.productTaxonomy.create({
              data: { productId, taxonomyId, tenantId: result.tenantId },
            });
            await tx.productTaxonomyHistory.create({
              data: {
                id: await nextId(tx),
                productId,
                taxonomyId,
                tenantId: result.tenantId,
                action: 'assign',
                changedBy: context.operator,
                actorType: 'system',
                reason: context.reason,
              },
            });
            counts.classifications++;
            counts.classificationChanges++;
          }
          // Deterministic publication spread across the past month so
          // published-at ordering interleaves sellers instead of reflecting
          // seed execution order.
          const jitterSeconds =
            (productId.charCodeAt(0) * 7919 + productId.charCodeAt(5) * 131) % 2592000;
          await tx.product.update({
            where: { id: productId },
            data: {
              status: 'published',
              publishedAt: new Date(Date.now() - jitterSeconds * 1000),
            },
          });
          await tx.productStatusHistory.create({
            data: {
              id: await nextId(tx),
              productId,
              tenantId: result.tenantId,
              previousStatus: 'draft',
              newStatus: 'published',
              changedBy: context.operator,
              actorType: 'system',
              reason: context.reason,
            },
          });

          // Declared fitment for every vehicle the archetype fits: the primary
          // application plus additional declared applications so vehicle-first
          // browsing has real breadth. Edges are merchant-sourced assertions
          // attributed to the seed operator, exactly as the fixture precedent.
          const edgeVehicles = new Set<string>([vehicleId]);
          for (const extra of arch.vehicles) {
            if (edgeVehicles.size >= Math.min(3, arch.vehicles.length)) break;
            if (rand() < 0.6) edgeVehicles.add(extra);
          }
          for (const edgeVehicleId of edgeVehicles) {
            await tx.fitmentEdge.create({
              data: {
                id: await nextId(tx),
                tenantId: result.tenantId,
                productId,
                vehicleId: edgeVehicleId,
                kind: 'fit',
                yearStart: null,
                yearEnd: null,
                source: 'merchant',
                assertedBy: context.operator,
                note: 'Demonstration declaration for local development review; not verified merchant evidence.',
              },
            });
            counts.fitmentEdges++;
          }

          seeded.push({
            productId,
            variantId,
            tenantId: result.tenantId,
            sku,
            name,
            arch,
            brand,
            vehicleId,
            price,
          });
          counts.products++;
          counts.variants++;
          counts.inventoryItems++;
          counts.inventoryAuditEvents++;
          counts.statusChanges++;
          produced++;
        }
      }
      return seeded;
    },
    { timeout: 120000, maxWait: 120000 },
  );

  // ---- Media (filesystem objects + rows replicating the confirmed state) ----
  // The dev API process runs with apps/api as its working directory, so its
  // default `.data/media` resolves there; the seed must target the same root.
  const mediaRoot =
    process.env.MEDIA_STORAGE_ROOT ?? join(__dirname, '../../../../apps/api/.data/media');
  await db.$transaction(
    async (tx) => {
      for (const product of products) {
        const rand = mulberry32(product.sku.length * 31337 + product.sku.charCodeAt(0));
        const imageCount = 2 + Math.floor(rand() * 2); // 2 to 3 images per product
        for (let index = 0; index < imageCount; index++) {
          const assetId = await nextId(tx);
          const objectKey = `tenant/${product.tenantId}/${assetId}`;
          const seed = `${product.sku}-${index}`;
          const png = renderProductImage(seed, product.arch.shape);
          const filePath = join(mediaRoot, ...objectKey.split('/'));
          mkdirSync(join(mediaRoot, 'tenant', product.tenantId), { recursive: true });
          if (!existsSync(filePath)) writeFileSync(filePath, png);
          const bytes = statSync(filePath).size;
          const altText = `${product.brand} ${product.arch.partType} illustration, view ${index + 1}`;
          await tx.mediaAsset.create({
            data: {
              id: assetId,
              tenantId: product.tenantId,
              kind: 'image',
              status: 'active',
              contentType: 'image/png',
              byteSize: BigInt(bytes),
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
    { timeout: 120000, maxWait: 120000 },
  );

  return counts;
}
