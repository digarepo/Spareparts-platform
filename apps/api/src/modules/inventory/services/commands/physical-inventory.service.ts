import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'crypto';
import { z } from 'zod';
import {
  InventoryStockCountListResponseSchema,
  PhysicalInventorySaleListResponseSchema,
  RecordInventoryStockCountRequestSchema,
  RecordInventoryStockCountResponseSchema,
  RecordPhysicalSaleRequestSchema,
  RecordPhysicalSaleResponseSchema,
  ReversePhysicalSaleRequestSchema,
  type InventoryStockCountListResponse,
  type PhysicalInventorySaleListResponse,
  type RecordInventoryStockCountRequest,
  type RecordPhysicalSaleRequest,
  type RequestContext,
  type ReversePhysicalSaleRequest,
} from '@spareparts/contracts';

import { PhysicalInventoryRepository } from '../../repositories/physical-inventory.repository';

const SaleMovementIdSchema = z.ulid();
const PhysicalSaleServiceResultSchema = RecordPhysicalSaleResponseSchema.omit({
  auditReference: true,
  correlationReference: true,
});
const InventoryStockCountServiceResultSchema = RecordInventoryStockCountResponseSchema.omit({
  auditReference: true,
  correlationReference: true,
});
type PhysicalSaleServiceResult = z.infer<typeof PhysicalSaleServiceResultSchema>;
type InventoryStockCountServiceResult = z.infer<typeof InventoryStockCountServiceResultSchema>;
const PhysicalHistoryQuerySchema = z.object({
  catalogVariantId: z.ulid(),
  limit: z.number().int().min(1).max(50).default(20),
});

/**
 * Application rules for merchant physical inventory operations.
 *
 * @remarks
 * The service derives identity exclusively from the authenticated tenant
 * context, canonicalizes retry payloads before fingerprinting, and never
 * trusts client-supplied tenant or staff identity. Persistence concurrency,
 * atomicity, and tenant isolation remain in the repository/database boundary.
 */
@Injectable()
export class PhysicalInventoryService {
  constructor(private readonly repository: PhysicalInventoryRepository) {}

  async recordPhysicalSale(
    request: RecordPhysicalSaleRequest,
    context: RequestContext,
  ): Promise<PhysicalSaleServiceResult & { auditEventId: string }> {
    const input = RecordPhysicalSaleRequestSchema.parse(request);
    const tenantId = this.requireTenantActor(context);
    const reference = this.normalizeOptionalText(input.reference);
    const requestFingerprint = this.fingerprint({
      operation: 'physical-sale-v1',
      tenantId,
      catalogVariantId: input.catalogVariantId,
      quantity: input.quantity,
      channel: input.channel,
      reference,
    });

    const result = await this.repository.recordPhysicalSale(
      tenantId,
      {
        catalogVariantId: input.catalogVariantId,
        operationId: input.operationId,
        requestFingerprint,
        quantity: input.quantity,
        channel: input.channel,
        reference,
      },
      context,
    );
    const response = PhysicalSaleServiceResultSchema.parse({
      success: true,
      duplicate: result.duplicate,
      sale: result.sale,
      quantities: result.quantities,
    });
    return { ...response, auditEventId: result.auditEventId };
  }

  async reversePhysicalSale(
    saleMovementId: string,
    request: ReversePhysicalSaleRequest,
    context: RequestContext,
  ): Promise<PhysicalSaleServiceResult & { auditEventId: string }> {
    const id = SaleMovementIdSchema.parse(saleMovementId);
    const input = ReversePhysicalSaleRequestSchema.parse(request);
    const tenantId = this.requireTenantActor(context);
    const reason = input.reason.trim();
    const requestFingerprint = this.fingerprint({
      operation: 'physical-sale-reversal-v1',
      tenantId,
      saleMovementId: id,
      reason,
    });

    const result = await this.repository.reversePhysicalSale(
      tenantId,
      id,
      {
        operationId: input.operationId,
        requestFingerprint,
        reason,
      },
      context,
    );
    const response = PhysicalSaleServiceResultSchema.parse({
      success: true,
      duplicate: result.duplicate,
      sale: result.sale,
      quantities: result.quantities,
    });
    return { ...response, auditEventId: result.auditEventId };
  }

  async listPhysicalSales(
    context: RequestContext,
    options: { catalogVariantId: string; limit?: number },
  ): Promise<PhysicalInventorySaleListResponse> {
    const tenantId = this.requireTenantActor(context);
    const query = PhysicalHistoryQuerySchema.parse(options);
    const result = await this.repository.listPhysicalSales(tenantId, context, query);
    return PhysicalInventorySaleListResponseSchema.parse(result);
  }

  async recordInventoryStockCount(
    request: RecordInventoryStockCountRequest,
    context: RequestContext,
  ): Promise<InventoryStockCountServiceResult> {
    const input = RecordInventoryStockCountRequestSchema.parse(request);
    const tenantId = this.requireTenantActor(context);
    const notes = this.normalizeOptionalText(input.notes);
    const requestFingerprint = this.fingerprint({
      operation: 'inventory-stock-count-v1',
      tenantId,
      catalogVariantId: input.catalogVariantId,
      countedQuantity: input.countedQuantity,
      notes,
    });

    const result = await this.repository.recordInventoryStockCount(
      tenantId,
      {
        catalogVariantId: input.catalogVariantId,
        operationId: input.operationId,
        requestFingerprint,
        countedQuantity: input.countedQuantity,
        notes,
      },
      context,
    );
    return InventoryStockCountServiceResultSchema.parse({
      success: true,
      duplicate: result.duplicate,
      count: result.count,
      quantities: result.quantities,
    });
  }

  async listInventoryStockCounts(
    context: RequestContext,
    options: { catalogVariantId: string; limit?: number },
  ): Promise<InventoryStockCountListResponse> {
    const tenantId = this.requireTenantActor(context);
    const query = PhysicalHistoryQuerySchema.parse(options);
    const result = await this.repository.listInventoryStockCounts(tenantId, context, query);
    return InventoryStockCountListResponseSchema.parse(result);
  }

  private requireTenantActor(context: RequestContext): string {
    if (!context.tenantId || context.actor.kind !== 'tenant' || !context.actor.userId) {
      throw new UnauthorizedException('Authenticated tenant staff context is required');
    }
    if (context.actor.tenantId !== context.tenantId) {
      throw new UnauthorizedException('Tenant actor and execution context do not match');
    }
    return context.tenantId;
  }

  private normalizeOptionalText(value: string | undefined): string | null {
    const normalized = value?.trim();
    return normalized ? normalized : null;
  }

  private fingerprint(payload: Record<string, unknown>): string {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }
}
