/**
 * Shared fulfillment transition vocabulary and human action labels.
 *
 * @remarks
 * The state machine mirrors the server-side fulfillment lifecycle. Action
 * labels use the operator's verbs: work on a new fulfillment starts by
 * preparing items, so the processing transition reads "Start preparing"
 * rather than the machine status name.
 */

import { formatStatusLabel } from '../../lib/status';

/** Explicit carrier-delivery fulfillment transitions per the state machine. */
export const CARRIER_TRANSITIONS: Record<string, string[]> = {
  created: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['dispatched', 'cancelled'],
  dispatched: ['completed'],
};
/** Explicit in-store-pickup fulfillment transitions. */
export const PICKUP_TRANSITIONS: Record<string, string[]> = {
  created: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['ready_for_pickup', 'cancelled'],
  ready_for_pickup: ['completed', 'cancelled'],
};

/**
 * Resolves the permitted transitions for a fulfillment in one state.
 *
 * @param method - The fulfillment method.
 * @param status - The current fulfillment status.
 * @returns Permitted target statuses.
 */
export function fulfillmentTransitions(method: string, status: string): string[] {
  return (method === 'in_store_pickup' ? PICKUP_TRANSITIONS : CARRIER_TRANSITIONS)[status] ?? [];
}

/**
 * The operator-facing label for one transition action.
 *
 * @param target - The target status of the transition.
 * @returns The action label.
 */
export function fulfillmentActionLabel(target: string): string {
  if (target === 'processing') return 'Start preparing';
  return `Mark ${formatStatusLabel(target)}`;
}

/**
 * The compact next-action hint for list rows, or null for terminal states.
 *
 * @param method - The fulfillment method.
 * @param status - The current fulfillment status.
 * @returns The next action text, or null when no work remains.
 */
export function fulfillmentNextAction(method: string, status: string): string | null {
  const forward = fulfillmentTransitions(method, status).filter((target) => target !== 'cancelled');
  const primary = forward[0];
  if (!primary) return null;
  if (primary === 'processing') return 'Next: start preparing';
  if (primary === 'packed') return 'Next: finish packing';
  if (primary === 'dispatched') return 'Next: dispatch';
  if (primary === 'ready_for_pickup') return 'Next: ready for pickup';
  if (primary === 'completed') {
    return method === 'in_store_pickup' ? 'Next: complete handover' : 'Next: complete delivery';
  }
  return null;
}

/** Explicit shipment transitions per the state machine. */
export const SHIPMENT_TRANSITIONS: Record<string, string[]> = {
  created: ['handed_to_carrier', 'failed'],
  handed_to_carrier: ['in_transit', 'failed'],
  in_transit: ['out_for_delivery', 'failed'],
  out_for_delivery: ['delivered', 'failed'],
};
