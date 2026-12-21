import { z } from 'zod';

const decimalAmount = z.string().regex(/^\d+(\.\d{1,2})?$/);
const isoDateTime = z.string().datetime();
const ulidLike = z.string().min(1);

/**
 * Cash-on-delivery collection lifecycle for one order obligation.
 *
 * @remarks `recorded` means the merchant confirmed full cash receipt from the
 * customer. `reversed` is a governed compensating state: the original record
 * is preserved and a new collection may be recorded after it.
 */
export const OrderCollectionStatusSchema = z.enum(['recorded', 'reversed']);
export type OrderCollectionStatus = z.infer<typeof OrderCollectionStatusSchema>;

/**
 * Merchant command recording full cash collection for one order.
 *
 * @remarks `collectedAmount` is a confirmation check: the server computes the
 * expected amount from the immutable order snapshot and rejects any value that
 * differs, so partial collection and overpayment cannot be recorded.
 */
export const RecordOrderCollectionRequestSchema = z.object({
  collectedAmount: decimalAmount,
  collectedAt: isoDateTime.optional(),
  receiptReference: z.string().trim().min(1).max(120).optional(),
  reason: z.string().trim().min(1).max(500).optional(),
});
export type RecordOrderCollectionRequest = z.infer<typeof RecordOrderCollectionRequestSchema>;

/** Governed compensating reversal of a recorded collection; reason required. */
export const ReverseOrderCollectionRequestSchema = z.object({
  reason: z.string().trim().min(10).max(500),
});
export type ReverseOrderCollectionRequest = z.infer<typeof ReverseOrderCollectionRequestSchema>;

/** Tenant/platform-safe payment collection view. */
export const OrderCollectionViewSchema = z.object({
  id: ulidLike,
  orderId: ulidLike,
  status: OrderCollectionStatusSchema,
  currency: z.string().min(3).max(3),
  expectedAmount: decimalAmount,
  collectedAmount: decimalAmount,
  collectedAt: isoDateTime,
  receiptReference: z.string().max(120).optional(),
  recordedBy: ulidLike.optional(),
  recordedAt: isoDateTime,
  reason: z.string().max(500).optional(),
  reversedAt: isoDateTime.optional(),
  reversedBy: ulidLike.optional(),
  reversalReason: z.string().max(500).optional(),
});
export type OrderCollectionView = z.infer<typeof OrderCollectionViewSchema>;

/** Explicit response for collection recording and replay. */
export const OrderCollectionResponseSchema = z.object({
  collection: OrderCollectionViewSchema,
  /** True when the request replayed an already-recorded collection. */
  alreadyRecorded: z.boolean(),
  correlationReference: z.string().min(1),
});
export type OrderCollectionResponse = z.infer<typeof OrderCollectionResponseSchema>;

/** Read response for the latest collection record; null when none exists. */
export const OrderCollectionLookupResponseSchema = z.object({
  collection: OrderCollectionViewSchema.nullable(),
});
export type OrderCollectionLookupResponse = z.infer<typeof OrderCollectionLookupResponseSchema>;

/**
 * Customer/merchant-facing collection state for one order.
 *
 * @remarks `not_required` means the order is not a cash-on-delivery obligation;
 * `awaiting_collection` means cash is still owed; `collected` means full cash
 * receipt was recorded; `reversed` means a recorded collection was governedly
 * reversed and the obligation is open again.
 */
export const OrderCollectionStateSchema = z.enum([
  'not_required',
  'awaiting_collection',
  'collected',
  'reversed',
]);
export type OrderCollectionState = z.infer<typeof OrderCollectionStateSchema>;
