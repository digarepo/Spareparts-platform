import type { EscrowControlStatus, EscrowResolution } from '@spareparts/contracts/payments';
import {
  assertPaymentActionAuthorized,
  type PaymentAuthorityScope,
} from '../authority/payment-authority';

/** Returns the terminal resolution implied by an escrow action. */
export function escrowResolutionForAction(action: 'release' | 'return'): EscrowResolution {
  return action === 'release' ? 'released_to_tenant' : 'returned_to_customer';
}

/**
 * Validates explicit authority and control state for escrow resolution.
 *
 * @throws {Error} When the actor or current control state is not eligible.
 */
export function assertEscrowResolutionPermitted(input: {
  actorScope: PaymentAuthorityScope;
  action: 'release' | 'return';
  status: EscrowControlStatus;
}): void {
  assertPaymentActionAuthorized(
    input.actorScope,
    input.action === 'release' ? 'release_escrow' : 'return_escrow',
  );
  if (!['held', 'in_escrow'].includes(input.status)) {
    throw new Error(`Escrow in status ${input.status} cannot be resolved again`);
  }
}
