import type { PaymentAttemptStatus, PaymentStatus } from '@spareparts/contracts/payments';

/** Internal transition requested by a provider event. */
export interface ProviderEventTransition {
  paymentStatus: PaymentStatus;
  attemptStatus: PaymentAttemptStatus;
  failureReason?: string;
}

/**
 * Maps provider-agnostic webhook event types onto explicit internal states.
 *
 * @remarks Unknown events are observations only. They remain in the append-only
 * provider inbox but never rewrite payment history.
 */
export function mapProviderEventType(eventType: string): ProviderEventTransition | null {
  switch (eventType) {
    case 'payment.processing':
      return { paymentStatus: 'processing', attemptStatus: 'processing' };
    case 'payment.completed':
    case 'payment.succeeded':
      return { paymentStatus: 'succeeded', attemptStatus: 'completed' };
    case 'payment.failed':
      return {
        paymentStatus: 'failed',
        attemptStatus: 'failed',
        failureReason: 'Provider reported payment failure',
      };
    case 'payment.cancelled':
      return {
        paymentStatus: 'cancelled',
        attemptStatus: 'failed',
        failureReason: 'Provider reported payment cancellation',
      };
    case 'payment.timeout':
      return {
        paymentStatus: 'processing',
        attemptStatus: 'timeout',
        failureReason: 'Provider timed out before a definitive outcome',
      };
    default:
      return null;
  }
}
