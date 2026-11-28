import type { PaymentSessionView, PaymentView } from '../contracts/payment.views';

/**
 * Pure payment-recovery semantics shared by success and failure routes.
 *
 * @remarks These helpers encode Domain S UX rules: payment state is never
 * order state, failure is terminal for that payment, and uncertain timeout
 * outcomes are not blindly retried.
 */
export function latestPayment(payments: PaymentView[]): PaymentView | undefined {
  return payments[0];
}

/** Returns whether a new payment may safely be initiated for a terminal failure. */
export function canRetryPayment(payment: PaymentView | undefined): boolean {
  if (!payment) return true;
  return ['failed', 'cancelled', 'expired'].includes(payment.status);
}

/** Returns whether payment uncertainty requires waiting/reconciliation rather than retry. */
export function hasUncertainOutcome(payment: PaymentView | undefined): boolean {
  if (!payment) return false;
  if (!['pending', 'processing', 'authorized', 'held'].includes(payment.status)) {
    return false;
  }
  return payment.attempts.some((attempt) => attempt.status === 'timeout');
}

/** Customer-safe payment status explanation that never implies order cancellation. */
export function paymentStatusMessage(payment: PaymentView | undefined): string {
  if (!payment) {
    return 'No online payment has been initiated for this order yet.';
  }
  switch (payment.status) {
    case 'succeeded':
      return 'Payment succeeded. This does not change the seller confirmation workflow.';
    case 'failed':
      return 'This payment failed. The order still exists and can be paid with a new attempt.';
    case 'processing':
    case 'pending':
    case 'authorized':
    case 'held':
      return 'Payment is in progress. Wait for confirmation before starting another attempt.';
    case 'cancelled':
    case 'expired':
      return 'This payment is no longer active. The order still exists and can be paid again.';
    case 'refunded':
      return 'This payment was refunded. Any repayment or reordering is a separate explicit action.';
  }
}

/** Returns the newest payment session, relying on the API's descending ordering. */
export function latestPaymentSession(
  sessions: PaymentSessionView[],
): PaymentSessionView | undefined {
  return sessions[0];
}

/** Returns whether a fresh payment session may safely be initiated. */
export function canRetryPaymentSession(session: PaymentSessionView | undefined): boolean {
  if (!session) return true;
  return ['failed', 'cancelled', 'expired'].includes(session.status);
}

/** Customer-safe payment session explanation that never implies order cancellation. */
export function paymentSessionStatusMessage(session: PaymentSessionView | undefined): string {
  if (!session) {
    return 'No online payment session has been initiated for these orders yet.';
  }
  switch (session.status) {
    case 'succeeded':
      return 'Payment succeeded. This does not change the seller confirmation workflow.';
    case 'failed':
      return 'This payment failed. The orders still exist and can be paid with a new session.';
    case 'processing':
    case 'pending':
    case 'authorized':
    case 'held':
      return 'Payment is in progress. Wait for confirmation before starting another session.';
    case 'cancelled':
    case 'expired':
      return 'This payment session is no longer active. The orders still exist and can be paid again.';
    case 'refunded':
      return 'This payment was refunded. Any repayment or reordering is a separate explicit action.';
  }
}
