import { z } from 'zod';

import { CatalogVariantIdSchema } from './identifiers';
import { InventoryQuantityBreakdownSchema } from './quantities';

/** Immediate physical sale channels supported in Release 1. */
export const PhysicalSaleChannelSchema = z.enum(['walk_in']);
export type PhysicalSaleChannel = z.infer<typeof PhysicalSaleChannelSchema>;

/** Derived lifecycle state of a physical sale movement. */
export const PhysicalInventorySaleStatusSchema = z.enum(['completed', 'reversed']);
export type PhysicalInventorySaleStatus = z.infer<typeof PhysicalInventorySaleStatusSchema>;

/** Merchant request to record one immediate in-store sale. */
export const RecordPhysicalSaleRequestSchema = z.object({
  catalogVariantId: CatalogVariantIdSchema,
  operationId: z.ulid(),
  quantity: z.number().int().min(1).max(10000),
  channel: PhysicalSaleChannelSchema,
  reference: z.string().trim().min(1).max(120).optional(),
});
export type RecordPhysicalSaleRequest = z.infer<typeof RecordPhysicalSaleRequestSchema>;

/** Merchant request to reverse one completed physical sale. */
export const ReversePhysicalSaleRequestSchema = z.object({
  operationId: z.ulid(),
  reason: z.string().trim().min(10).max(500),
});
export type ReversePhysicalSaleRequest = z.infer<typeof ReversePhysicalSaleRequestSchema>;

/** Linked compensating movement evidence for a reversed physical sale. */
export const PhysicalInventorySaleReversalSchema = z.object({
  movementId: z.ulid(),
  operationId: z.ulid(),
  reason: z.string().min(1),
  reversedByAccountId: z.string().min(1),
  createdAt: z.iso.datetime(),
});
export type PhysicalInventorySaleReversal = z.infer<typeof PhysicalInventorySaleReversalSchema>;

/** Operational physical sale view derived from append-only stock movement evidence. */
export const PhysicalInventorySaleRecordSchema = z.object({
  id: z.ulid(),
  operationId: z.ulid(),
  catalogVariantId: CatalogVariantIdSchema,
  productName: z.string().min(1),
  variantName: z.string().min(1),
  sku: z.string().min(1),
  quantity: z.number().int().positive(),
  channel: PhysicalSaleChannelSchema,
  reference: z.string().min(1).nullable(),
  staffAccountId: z.string().min(1),
  status: PhysicalInventorySaleStatusSchema,
  reversal: PhysicalInventorySaleReversalSchema.nullable(),
  createdAt: z.iso.datetime(),
});
export type PhysicalInventorySaleRecord = z.infer<typeof PhysicalInventorySaleRecordSchema>;

/** Result of recording a physical sale or replaying the same operation. */
export const RecordPhysicalSaleResponseSchema = z.object({
  success: z.literal(true),
  duplicate: z.boolean(),
  sale: PhysicalInventorySaleRecordSchema,
  quantities: InventoryQuantityBreakdownSchema,
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});
export type RecordPhysicalSaleResponse = z.infer<typeof RecordPhysicalSaleResponseSchema>;

/** Result of reversing a physical sale or replaying the same reversal operation. */
export const ReversePhysicalSaleResponseSchema = RecordPhysicalSaleResponseSchema;
export type ReversePhysicalSaleResponse = RecordPhysicalSaleResponse;

/** Bounded physical sale history response. */
export const PhysicalInventorySaleListResponseSchema = z.object({
  items: z.array(PhysicalInventorySaleRecordSchema),
  truncated: z.boolean(),
});
export type PhysicalInventorySaleListResponse = z.infer<
  typeof PhysicalInventorySaleListResponseSchema
>;

/** Merchant request to record a physical stock count without changing quantities. */
export const RecordInventoryStockCountRequestSchema = z.object({
  catalogVariantId: CatalogVariantIdSchema,
  operationId: z.ulid(),
  countedQuantity: z.number().int().min(0).max(1000000),
  notes: z.string().trim().min(1).max(500).optional(),
});
export type RecordInventoryStockCountRequest = z.infer<
  typeof RecordInventoryStockCountRequestSchema
>;

/** Append-only physical stock-count evidence. */
export const InventoryStockCountRecordSchema = z.object({
  id: z.ulid(),
  operationId: z.ulid(),
  catalogVariantId: CatalogVariantIdSchema,
  productName: z.string().min(1),
  variantName: z.string().min(1),
  sku: z.string().min(1),
  countedQuantity: z.number().int().nonnegative(),
  systemOnHandQuantity: z.number().int().nonnegative(),
  systemReservedQuantity: z.number().int().nonnegative(),
  systemAllocatedQuantity: z.number().int().nonnegative(),
  discrepancy: z.number().int(),
  committedShortfall: z.number().int().nonnegative(),
  notes: z.string().min(1).nullable(),
  countedByAccountId: z.string().min(1),
  createdAt: z.iso.datetime(),
});
export type InventoryStockCountRecord = z.infer<typeof InventoryStockCountRecordSchema>;

/** Result of recording a stock count or replaying the same operation. */
export const RecordInventoryStockCountResponseSchema = z.object({
  success: z.literal(true),
  duplicate: z.boolean(),
  count: InventoryStockCountRecordSchema,
  quantities: InventoryQuantityBreakdownSchema,
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});
export type RecordInventoryStockCountResponse = z.infer<
  typeof RecordInventoryStockCountResponseSchema
>;

/** Bounded stock-count history response. */
export const InventoryStockCountListResponseSchema = z.object({
  items: z.array(InventoryStockCountRecordSchema),
  truncated: z.boolean(),
});
export type InventoryStockCountListResponse = z.infer<typeof InventoryStockCountListResponseSchema>;
