/** Explicit actor scopes that may attempt payment-domain actions. */
export type PaymentAuthorityScope = 'customer' | 'tenant' | 'platform' | 'system';

/** Closed set of payment-domain actions requiring authority validation. */
export type PaymentAuthorityAction =
  | 'initiate_payment'
  | 'initiate_payment_session'
  | 'read_payment'
  | 'release_escrow'
  | 'return_escrow'
  | 'redirect_escrow';

const ACTION_AUTHORITY: Readonly<Record<PaymentAuthorityAction, readonly PaymentAuthorityScope[]>> =
  {
    initiate_payment: ['customer'],
    initiate_payment_session: ['customer'],
    read_payment: ['customer', 'tenant', 'platform'],
    release_escrow: ['platform'],
    return_escrow: ['platform'],
    redirect_escrow: ['platform'],
  };

/** Returns whether the explicit actor scope may perform the payment action. */
export function isPaymentActionAuthorized(
  scope: PaymentAuthorityScope,
  action: PaymentAuthorityAction,
): boolean {
  return ACTION_AUTHORITY[action].includes(scope);
}

/**
 * Enforces deny-by-default payment authority.
 *
 * @throws {Error} When the scope is not explicitly authorized for the action.
 */
export function assertPaymentActionAuthorized(
  scope: PaymentAuthorityScope,
  action: PaymentAuthorityAction,
): void {
  if (!isPaymentActionAuthorized(scope, action)) {
    throw new Error(`Payment authority scope ${scope} cannot perform ${action}`);
  }
}
