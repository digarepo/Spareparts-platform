import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import { generateULID } from '@spareparts/contracts';
import { Decimal } from 'decimal.js';
import {
  CART_LIFETIME_DAYS,
  CART_MAX_LINE_QUANTITY,
  CART_MAX_LINES,
} from '../../policy/operational-policies';

/**
 * Server cart service for the storefront.
 *
 * @remarks
 * - **Scope:** Customer-context cart sync, read, and validation.
 * - **Authority:** The server cart is the authoritative source for
 *   checkout. The client's local cart is intent that gets reconciled here.
 * - **Model:** one `Cart` row per (customerId, tenantId) per the Prisma
 *   schema; the logical storefront cart is the union across tenants.
 *   `customerId` is the customer Account id, or the synthetic `guest:<id>`
 *   for possession-token guests — identical code path either way.
 * - **Invariants (Domain N):** carts are mutable intent; nothing here
 *   creates orders, reserves inventory, or silently rewrites observed
 *   prices on read. `syncLines` is the explicit write path and records a
 *   fresh price snapshot; `validateCart` reports drift without mutating.
 */
interface ResolvedLineForSync {
  variantId: string;
  quantity: number;
  unitPrice: string;
  productName: string;
  variantName: string;
}

@Injectable()
export class CartsService {
  private readonly logger = new Logger(CartsService.name);

  private static readonly CART_TTL_DAYS = CART_LIFETIME_DAYS;
  private static readonly MAX_QUANTITY = CART_MAX_LINE_QUANTITY;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Returns all active carts for the customer context, grouped per tenant.
   *
   * @param customerId - Customer account id or guest:<id>
   * @returns Cart views with tenant display names and computed totals
   */
  async getCarts(customerId: string): Promise<ServerCartView> {
    const carts = await this.prisma.db.cart.findMany({
      where: { customerId, status: 'active' },
      include: { items: true },
      orderBy: { updatedAt: 'desc' },
    });

    return this.buildView(customerId, carts);
  }

  /**
   * Synchronizes the client's cart lines to the server cart.
   *
   * @remarks
   * Full-sync semantics: the submitted line set replaces the customer's
   * entire active cart. Variants are resolved server-side (existence,
   * publication via RLS, tenant attribution, current price); lines that
   * cannot resolve are reported per-line, never silently dropped or
   * silently re-priced — the response tells the client exactly what
   * happened to each submitted line.
   *
   * @param customerId - Customer context id
   * @param lines - Submitted lines `{ variantId, quantity }`
   * @returns Updated cart view plus per-line outcomes
   */
  async syncLines(
    customerId: string,
    lines: CartLineInput[],
  ): Promise<{ cart: ServerCartView; outcomes: SyncLineOutcome[] }> {
    if (!Array.isArray(lines)) {
      throw new BadRequestException('lines must be an array');
    }

    // Resource bound (SEC13-041): the submitted set replaces the whole cart,
    // so capping the request caps the cart itself. Explicit rejection, no
    // partial application.
    if (lines.length > CART_MAX_LINES) {
      throw new BadRequestException(`cart supports at most ${CART_MAX_LINES} lines`);
    }

    // Normalize: merge duplicate variants, validate quantities.
    const merged = new Map<string, number>();
    const outcomes: SyncLineOutcome[] = [];
    for (const line of lines) {
      const variantId = String(line?.variantId ?? '');
      const quantity = Number(line?.quantity);
      if (!variantId) {
        outcomes.push({ variantId: '', outcome: 'invalid', reason: 'missing variantId' });
        continue;
      }
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > CartsService.MAX_QUANTITY) {
        outcomes.push({ variantId, outcome: 'invalid', reason: 'quantity must be 1-999' });
        continue;
      }
      merged.set(variantId, (merged.get(variantId) ?? 0) + quantity);
    }

    // Resolve variants under the customer context — RLS exposes only
    // published products, so drafts/missing variants come back absent.
    const variantIds = [...merged.keys()];
    const variants = variantIds.length
      ? await this.prisma.db.variant.findMany({
          where: { id: { in: variantIds }, deletedAt: null },
          include: { product: true },
        })
      : [];
    const byVariant = new Map(variants.map((v) => [v.id, v]));

    // Group accepted lines by the product's tenant — cross-tenant
    // attribution is server-derived, never client-supplied.
    const byTenant = new Map<string, ResolvedLineForSync[]>();

    for (const [variantId, quantity] of merged) {
      const variant = byVariant.get(variantId);
      if (!variant || variant.product.status !== 'published') {
        outcomes.push({ variantId, outcome: 'unavailable', reason: 'not published or not found' });
        continue;
      }
      const attrs = variant.attributes as Record<string, unknown> | null;
      const rawPrice = attrs?.['price'];
      if (rawPrice === undefined || rawPrice === null || Number.isNaN(Number(rawPrice))) {
        outcomes.push({ variantId, outcome: 'unavailable', reason: 'no current price' });
        continue;
      }
      const tenantId = variant.product.tenantId;
      const bucket = byTenant.get(tenantId) ?? [];
      bucket.push({
        variantId,
        quantity,
        unitPrice: Number(rawPrice).toFixed(2),
        productName: variant.product.name,
        variantName: variant.name,
      });
      byTenant.set(tenantId, bucket);
      outcomes.push({ variantId, outcome: 'synced', tenantId });
    }

    const expiresAt = new Date(Date.now() + CartsService.CART_TTL_DAYS * 24 * 60 * 60 * 1000);

    // The write phase is one RLS transaction: full-sync semantics require
    // the delete/replace of the line set to be atomic with cart creation.
    // Concurrent first-time syncs race the partial unique index on active
    // carts — exactly one transaction wins, the loser's insert raises
    // P2002 once the winner commits, and the bounded retry then adopts
    // the winner's row and replaces its lines. Serialization is therefore
    // last-writer-wins per sync with no duplicate lines and no 500s.
    const updatedCarts = await this.writeSyncWithAdoption(customerId, byTenant, expiresAt);

    const view = await this.buildView(customerId, updatedCarts as never);
    return { cart: view, outcomes };
  }

  /**
   * Applies the cart replacement inside a single RLS transaction,
   * retrying once when a concurrent sync wins the active-cart slot.
   *
   * @param customerId - Customer context id
   * @param byTenant - Accepted lines grouped by tenant
   * @param expiresAt - Fresh expiry for the mutable intent window
   * @returns Updated cart rows including their items
   */
  private async writeSyncWithAdoption(
    customerId: string,
    byTenant: Map<string, ResolvedLineForSync[]>,
    expiresAt: Date,
  ) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
          const tx = txUnknown as Prisma.TransactionClient;
          // Serialize every sync for this customer through one
          // transaction-scoped advisory lock acquired before any mutation.
          // Row locking cannot do this: first-time syncs have no rows to
          // lock yet, and concurrent multi-tenant creations insert unique
          // keys in independent orders — the inversion deadlocks (40P01).
          // The advisory lock has no ordering inversion because every sync
          // acquires exactly one lock, first, keyed only on the customer.
          // Collisions across unrelated customers cost a little mutual
          // waiting but never correctness. Locking is per-transaction, so
          // the lock releases automatically at commit or rollback.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${customerId}, 0))`;
          const activeCarts = await tx.cart.findMany({
            where: { customerId, status: 'active' },
          });
          for (const cart of activeCarts) {
            await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
          }

          const updatedCarts = [];
          for (const [tenantId, tenantLines] of byTenant) {
            const existing = activeCarts.find((c) => c.tenantId === tenantId);
            const cart =
              existing ??
              (await tx.cart.create({
                data: {
                  id: `cart_${generateULID()}`,
                  customerId,
                  tenantId,
                  status: 'active',
                  expiresAt,
                },
              }));

            for (const line of tenantLines) {
              const lineTotal = new Decimal(line.unitPrice).times(line.quantity).toFixed(2);
              await tx.cartItem.create({
                data: {
                  id: `cartitem_${generateULID()}`,
                  cartId: cart.id,
                  customerId,
                  tenantId,
                  catalogVariantId: line.variantId,
                  quantity: line.quantity,
                  observedUnitPrice: line.unitPrice,
                  lineTotal,
                  productName: line.productName,
                  variantName: line.variantName,
                  priceCapturedAt: new Date(),
                },
              });
            }

            const refreshed = await tx.cart.findFirst({
              where: { id: cart.id },
              include: { items: true },
            });
            updatedCarts.push(refreshed!);
          }

          // Empty carts (tenant removed entirely) stay active but itemless.
          const represented = new Set(updatedCarts.map((c) => c.id));
          for (const cart of activeCarts) {
            if (!represented.has(cart.id)) {
              updatedCarts.push({ ...cart, items: [] });
            }
          }
          return updatedCarts;
        });
      } catch (error) {
        const code = (error as { code?: unknown })?.code;
        // The only unique violation this unit of work can hit is the
        // active-cart slot when a concurrent first-time sync wins the
        // race. The retry then reads the winner's committed row.
        if (code === 'P2002' && attempt < maxAttempts) continue;
        throw error;
      }
    }
    throw new Error('unreachable: cart synchronization retry loop exhausted');
  }

  /**
   * Validates the customer's active carts against the current catalog.
   *
   * @remarks
   * Reports per-line drift — never mutates. `checkoutReady` is true only
   * when every line is fully consistent; the UI must reconcile (re-sync)
   * before placing an order otherwise.
   *
   * @param customerId - Customer context id
   * @returns Per-line validation report
   */
  async validateCart(customerId: string): Promise<CartValidationReport> {
    const carts = await this.prisma.db.cart.findMany({
      where: { customerId, status: 'active' },
      include: { items: true },
    });

    const reportLines: ValidationLine[] = [];

    for (const cart of carts) {
      for (const item of cart.items) {
        const variant = await this.prisma.db.variant.findFirst({
          where: { id: item.catalogVariantId, deletedAt: null },
          include: { product: true },
        });

        const base = {
          cartId: cart.id,
          cartItemId: item.id,
          variantId: item.catalogVariantId,
          tenantId: item.tenantId,
          productName: item.productName,
          variantName: item.variantName,
          quantity: item.quantity,
          observedUnitPrice: item.observedUnitPrice,
        };

        if (!variant || variant.product.status !== 'published') {
          reportLines.push({
            ...base,
            status: 'unavailable',
            currentPrice: null,
            currentStock: null,
            issues: ['no longer available'],
          });
          continue;
        }

        const attrs = variant.attributes as Record<string, unknown> | null;
        const rawPrice = attrs?.['price'];
        const inventory = await this.prisma.db.inventoryItem.findFirst({
          where: {
            tenantId: item.tenantId,
            catalogVariantId: item.catalogVariantId,
            isActive: true,
            isSellable: true,
          },
        });
        const currentStock = inventory
          ? inventory.onHandQuantity - inventory.reservedQuantity - inventory.allocatedQuantity
          : 0;
        const currentPrice =
          rawPrice !== undefined && rawPrice !== null && !Number.isNaN(Number(rawPrice))
            ? Number(rawPrice).toFixed(2)
            : null;

        if (currentPrice === null) {
          reportLines.push({
            ...base,
            status: 'unavailable',
            currentPrice: null,
            currentStock: null,
            issues: ['not purchasable'],
          });
          continue;
        }

        const issues: string[] = [];
        let status: ValidationLine['status'] = 'ok';

        if (!new Decimal(currentPrice).equals(new Decimal(item.observedUnitPrice))) {
          issues.push(`price changed from ${item.observedUnitPrice} to ${currentPrice}`);
          status = 'price_changed';
        }

        if (currentStock < item.quantity) {
          issues.push(
            currentStock === 0 ? 'no sellable inventory' : `only ${currentStock} in stock`,
          );
          status = 'insufficient_stock';
        }

        reportLines.push({ ...base, status, currentPrice, currentStock, issues });
      }
    }

    return {
      lines: reportLines,
      checkoutReady: reportLines.length > 0 && reportLines.every((l) => l.status === 'ok'),
      hasLines: reportLines.length > 0,
    };
  }

  /**
   * Builds the tenant-grouped cart view with display names and totals.
   */
  private async buildView(
    customerId: string,
    carts: Array<{
      id: string;
      tenantId: string;
      status: string;
      expiresAt: Date | null;
      items: Array<{
        id: string;
        catalogVariantId: string;
        quantity: number;
        observedUnitPrice: string;
        lineTotal: string;
        productName: string;
        variantName: string;
      }>;
    }>,
  ): Promise<ServerCartView> {
    const tenantIds = [...new Set(carts.map((c) => c.tenantId))];
    const tenants = tenantIds.length
      ? await this.prisma.db.tenant.findMany({
          where: { id: { in: tenantIds } },
          select: { id: true, name: true },
        })
      : [];
    const tenantNames = new Map(tenants.map((t) => [t.id, t.name]));

    const cartViews = carts.map((cart) => {
      const items = cart.items.map((item) => ({
        id: item.id,
        variantId: item.catalogVariantId,
        quantity: item.quantity,
        unitPrice: item.observedUnitPrice,
        lineTotal: new Decimal(item.observedUnitPrice).times(item.quantity).toFixed(2),
        productName: item.productName,
        variantName: item.variantName,
      }));
      const subtotal = items
        .reduce((sum, i) => sum.plus(new Decimal(i.unitPrice).times(i.quantity)), new Decimal(0))
        .toFixed(2);
      return {
        id: cart.id,
        tenantId: cart.tenantId,
        tenantName: tenantNames.get(cart.tenantId) ?? cart.tenantId,
        status: cart.status,
        expiresAt: cart.expiresAt,
        items,
        subtotal,
      };
    });

    const grandTotal = cartViews
      .reduce((sum, c) => sum.plus(new Decimal(c.subtotal)), new Decimal(0))
      .toFixed(2);
    const itemCount = cartViews.reduce(
      (n, c) => n + c.items.reduce((q, i) => q + i.quantity, 0),
      0,
    );

    return { customerId, carts: cartViews, itemCount, grandTotal };
  }
}

export interface CartLineInput {
  variantId: string;
  quantity: number;
}

export interface SyncLineOutcome {
  variantId: string;
  outcome: 'synced' | 'unavailable' | 'invalid';
  tenantId?: string;
  reason?: string;
}

export interface ServerCartView {
  customerId: string;
  carts: Array<{
    id: string;
    tenantId: string;
    tenantName: string;
    status: string;
    expiresAt: Date | null;
    items: Array<{
      id: string;
      variantId: string;
      quantity: number;
      unitPrice: string;
      lineTotal: string;
      productName: string;
      variantName: string;
    }>;
    subtotal: string;
  }>;
  itemCount: number;
  grandTotal: string;
}

export interface ValidationLine {
  cartId: string;
  cartItemId: string;
  variantId: string;
  tenantId: string;
  productName: string;
  variantName: string;
  quantity: number;
  observedUnitPrice: string;
  currentPrice: string | null;
  currentStock: number | null;
  status: 'ok' | 'price_changed' | 'unavailable' | 'insufficient_stock';
  issues: string[];
}

export interface CartValidationReport {
  lines: ValidationLine[];
  checkoutReady: boolean;
  hasLines: boolean;
}
