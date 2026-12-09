/**
 * Builds explicitly requested, attributable development fixtures without fabricated commercial history.
 *
 * @remarks
 * - Scope: dedicated local development/test databases only.
 * - Authority: the privileged login verified by the seed runner.
 * - Invariants: repeat runs preserve edited stock and credentials; no orders or payments are created.
 */
import { hash, argon2id } from 'argon2';
import type { Prisma } from '@prisma/client';
import { SeedSafetyError, type SeedOptions } from './options';

const revision = 'spareparts-development-fixtures-v1';
const fixtureId = (value: number): string => `01K${String(value).padStart(23, '0')}`;

/** Identifies deterministic, synthetic development records, never production defaults. */
export const developmentFixtures = {
  sellers: [
    {
      tenantId: fixtureId(1),
      productId: fixtureId(11),
      variantId: fixtureId(21),
      inventoryId: fixtureId(31),
      name: 'Development Merchant A',
      product: 'Development Brake Pads',
      slug: 'development-brake-pads',
      price: 1500,
      stock: 12,
    },
    {
      tenantId: fixtureId(2),
      productId: fixtureId(12),
      variantId: fixtureId(22),
      inventoryId: fixtureId(32),
      name: 'Development Merchant B',
      product: 'Development Oil Filter',
      slug: 'development-oil-filter',
      price: 750,
      stock: 8,
    },
  ],
  customer: {
    identityId: fixtureId(81),
    accountId: fixtureId(82),
    email: 'buyer@spareparts-development.test',
  },
  /**
   * Shared platform vehicle reference rows (Domain AO). They are reference
   * data, not tenant records; fixtures only provide the local development
   * copy a merchant selector can browse.
   */
  vehicles: [
    {
      id: fixtureId(41),
      make: 'Toyota',
      model: 'Corolla',
      generation: 'E140',
      yearStart: 2006,
      yearEnd: 2013,
      marketVariant: '',
    },
    {
      id: fixtureId(42),
      make: 'Toyota',
      model: 'Corolla',
      generation: 'E170',
      yearStart: 2013,
      yearEnd: 2019,
      marketVariant: '',
    },
    {
      id: fixtureId(43),
      make: 'Toyota',
      model: 'Hilux',
      generation: 'AN120',
      yearStart: 2015,
      yearEnd: 2100,
      marketVariant: '',
    },
    {
      id: fixtureId(44),
      make: 'Nissan',
      model: 'Patrol',
      generation: 'Y61',
      yearStart: 1997,
      yearEnd: 2010,
      marketVariant: '',
    },
    {
      id: fixtureId(45),
      make: 'Hyundai',
      model: 'Tucson',
      generation: 'TL',
      yearStart: 2015,
      yearEnd: 2020,
      marketVariant: '',
    },
    {
      id: fixtureId(46),
      make: 'Suzuki',
      model: 'Jimny',
      generation: 'JB74',
      yearStart: 2018,
      yearEnd: 2100,
      marketVariant: '',
    },
  ] as const,
};

async function nextId(tx: Prisma.TransactionClient): Promise<string> {
  const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT public.generate_ulid() AS id`;
  if (!row)
    throw new SeedSafetyError('Database ULID bootstrap is required before fixture creation.');
  return row.id;
}

/**
 * Initializes two merchant catalogs and one customer using an already authorized seed transaction.
 *
 * @param tx - The verified seed transaction; not an application request client.
 * @param options - Explicit fixture inputs, including a non-default customer password.
 * @param databaseUser - Actual PostgreSQL principal recorded in fixture audit metadata.
 * @returns Counts of newly created records, with no credentials or connection details.
 * @throws {SeedSafetyError} When fixed fixture identifiers collide with unrelated or incomplete data.
 * @throws {Error} When hashing, registration, or persistence fails; the caller must roll back.
 * @example
 * await seedDevelopmentFixtures(tx, options, databaseUser);
 */
export async function seedDevelopmentFixtures(
  tx: Prisma.TransactionClient,
  options: SeedOptions & { fixtures: true },
  databaseUser: string,
): Promise<Record<string, number>> {
  const counts = {
    tenants: 0,
    products: 0,
    variants: 0,
    inventoryItems: 0,
    stockMovements: 0,
    inventoryAuditEvents: 0,
    productStatusChanges: 0,
    identities: 0,
    accounts: 0,
    credentials: 0,
    taxonomies: 0,
    classifications: 0,
    classificationChanges: 0,
    vehicles: 0,
    fitmentEdges: 0,
  };
  const reason = 'Explicit development fixture initialization; not commercial activity';
  const [bootstrap] = await tx.$queryRaw<{ ready: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
                   JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                   WHERE n.nspname = 'app' AND p.proname = 'bootstrap_register_customer')
      AND to_regprocedure('public.generate_ulid()') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_catalog.pg_trigger
                  WHERE tgrelid = 'public.inventory_items'::regclass
                    AND tgname = 'inventory_items_audit_trigger' AND tgenabled IN ('O', 'A')) AS ready
  `;
  if (!bootstrap?.ready) {
    throw new SeedSafetyError(
      'Apply the complete database/RLS bootstrap before development fixtures.',
    );
  }
  await tx.$executeRaw`
    SELECT set_config('app.current_identity_id', ${options.operator}, true),
           set_config('app.audit_reason', ${reason}, true),
           set_config('app.audit_metadata', ${JSON.stringify({ fixture: revision, databaseUser })}, true)
  `;
  const taxonomyId = fixtureId(71);
  const taxonomy = await tx.taxonomy.findUnique({ where: { id: taxonomyId } });
  if (
    taxonomy &&
    (taxonomy.metadata as Record<string, unknown> | null)?.['seedFixture'] !== revision
  ) {
    throw new SeedSafetyError('The reserved development taxonomy identifier is already in use.');
  }
  if (!taxonomy) {
    await tx.taxonomy.create({
      data: { id: taxonomyId, label: 'Development parts', metadata: { seedFixture: revision } },
    });
    counts.taxonomies++;
  }
  for (const seller of developmentFixtures.sellers) {
    const tenant = await tx.tenant.findUnique({ where: { id: seller.tenantId } });
    if (tenant && tenant.name !== seller.name) {
      throw new SeedSafetyError(
        'Development tenant identifiers are already in use; nothing is overwritten.',
      );
    }
    if (!tenant) {
      await tx.tenant.create({ data: { id: seller.tenantId, name: seller.name } });
      counts.tenants++;
    }
    const product = await tx.product.findUnique({ where: { id: seller.productId } });
    const variant = await tx.variant.findUnique({ where: { id: seller.variantId } });
    const inventory = await tx.inventoryItem.findUnique({ where: { id: seller.inventoryId } });
    if (product) {
      const attributes = variant?.attributes as Record<string, unknown> | null;
      if (
        product.tenantId !== seller.tenantId ||
        variant?.productId !== product.id ||
        variant.tenantId !== seller.tenantId ||
        attributes?.['seedFixture'] !== revision ||
        inventory?.tenantId !== seller.tenantId ||
        inventory.catalogVariantId !== seller.variantId
      ) {
        throw new SeedSafetyError(
          'Development product identifiers are already in use or incomplete; nothing is overwritten.',
        );
      }
      continue;
    }
    if (variant || inventory) {
      throw new SeedSafetyError('Development inventory or variant identifiers are already in use.');
    }
    await tx.product.create({
      data: {
        id: seller.productId,
        tenantId: seller.tenantId,
        name: seller.product,
        slug: seller.slug,
        status: 'draft',
        description: reason,
      },
    });
    await tx.variant.create({
      data: {
        id: seller.variantId,
        tenantId: seller.tenantId,
        productId: seller.productId,
        sku: `DEV-${seller.variantId}`,
        name: 'Development standard',
        attributes: { price: seller.price, stock: seller.stock, seedFixture: revision },
      },
    });
    await tx.inventoryItem.create({
      data: {
        id: seller.inventoryId,
        tenantId: seller.tenantId,
        catalogVariantId: seller.variantId,
        onHandQuantity: seller.stock,
        isActive: true,
        isSellable: true,
        source: revision,
      },
    });
    await tx.stockMovement.create({
      data: {
        id: await nextId(tx),
        tenantId: seller.tenantId,
        inventoryId: seller.inventoryId,
        movementType: 'increase',
        quantity: seller.stock,
        initiatedBy: options.operator,
        reason,
      },
    });
    await tx.productTaxonomy.create({
      data: { productId: seller.productId, taxonomyId, tenantId: seller.tenantId },
    });
    await tx.productTaxonomyHistory.create({
      data: {
        id: await nextId(tx),
        productId: seller.productId,
        taxonomyId,
        tenantId: seller.tenantId,
        action: 'assign',
        changedBy: options.operator,
        actorType: 'system',
        reason,
      },
    });
    counts.classifications++;
    counts.classificationChanges++;
    await tx.product.update({
      where: { id: seller.productId },
      data: { status: 'published', publishedAt: new Date() },
    });
    await tx.productStatusHistory.create({
      data: {
        id: await nextId(tx),
        productId: seller.productId,
        tenantId: seller.tenantId,
        previousStatus: 'draft',
        newStatus: 'published',
        changedBy: options.operator,
        actorType: 'system',
        reason,
      },
    });
    counts.products++;
    counts.variants++;
    counts.inventoryItems++;
    counts.stockMovements++;
    counts.inventoryAuditEvents++;
    counts.productStatusChanges++;
  }
  const customer = developmentFixtures.customer;
  const identity = await tx.identity.findUnique({
    where: { id: customer.identityId },
    include: { accounts: true, passwordCredentials: true },
  });
  if (identity) {
    if (
      identity.email !== customer.email ||
      !identity.accounts.some(
        (account) =>
          account.id === customer.accountId &&
          account.scopeCode === 'customer' &&
          account.tenantId === null,
      ) ||
      identity.passwordCredentials.length !== 1
    ) {
      throw new SeedSafetyError(
        'Development customer identifiers are already in use or incomplete; credentials are not overwritten.',
      );
    }
  } else {
    if (await tx.identity.findUnique({ where: { email: customer.email } })) {
      throw new SeedSafetyError('The reserved development email is already in use.');
    }
    const passwordHash = await hash(options.customerPassword, { type: argon2id });
    await tx.$executeRaw`SELECT set_config('app.actor_kind', 'anonymous', true)`;
    await tx.$queryRaw`SELECT * FROM app.bootstrap_register_customer(${customer.identityId}, ${customer.email}, ${passwordHash}, ${customer.accountId})`;
    counts.identities++;
    counts.accounts++;
    counts.credentials++;
  }
  for (const vehicle of developmentFixtures.vehicles) {
    const existing = await tx.vehicle.findUnique({ where: { id: vehicle.id } });
    if (existing) continue;
    await tx.vehicle.create({
      data: {
        id: vehicle.id,
        make: vehicle.make,
        model: vehicle.model,
        generation: vehicle.generation,
        yearStart: vehicle.yearStart,
        yearEnd: vehicle.yearEnd,
        marketVariant: vehicle.marketVariant,
      },
    });
    counts.vehicles++;
  }

  // Declared fitment fixtures (Domain AO): explicit assertions attributed
  // to the seed operator, mirroring what a merchant would declare through
  // the governed surface. They make the buyer-facing three-state display,
  // restrictive filtering, and Tier-2 relatedness demonstrable in dev.
  // The brake pads fit the Corolla E140 fully but carry a demonstration
  // exclusion for the first two years; the oil filter fits the same
  // vehicle without exclusions.
  const fixtureEdges = [
    {
      productId: fixtureId(11),
      tenantId: fixtureId(1),
      vehicleId: fixtureId(41),
      kind: 'fit',
      yearStart: null,
      yearEnd: null,
    },
    {
      productId: fixtureId(11),
      tenantId: fixtureId(1),
      vehicleId: fixtureId(41),
      kind: 'exclusion',
      yearStart: 2006,
      yearEnd: 2007,
    },
    {
      productId: fixtureId(12),
      tenantId: fixtureId(2),
      vehicleId: fixtureId(41),
      kind: 'fit',
      yearStart: null,
      yearEnd: null,
    },
  ] as const;
  for (const edge of fixtureEdges) {
    const existing = await tx.fitmentEdge.findFirst({
      where: {
        productId: edge.productId,
        vehicleId: edge.vehicleId,
        kind: edge.kind,
      },
    });
    if (existing) continue;
    const vehicle = await tx.vehicle.findUnique({ where: { id: edge.vehicleId } });
    const product = await tx.product.findUnique({ where: { id: edge.productId } });
    if (!vehicle || !product) continue;
    await tx.fitmentEdge.create({
      data: {
        id: await nextId(tx),
        tenantId: edge.tenantId,
        productId: edge.productId,
        vehicleId: edge.vehicleId,
        kind: edge.kind,
        yearStart: edge.yearStart,
        yearEnd: edge.yearEnd,
        source: 'merchant',
        assertedBy: options.operator,
        note: 'Development fixture declaration; not merchant evidence.',
      },
    });
    counts.fitmentEdges++;
  }
  return counts;
}
