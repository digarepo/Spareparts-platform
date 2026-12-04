import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { Button } from '@spareparts/ui';
import { normalizeApiError } from '../../lib/api';
import { initiatePaymentSession, paymentSessionKey } from '../../lib/payment/payment-client';
import { storePaymentCheckoutContexts } from '../../lib/payment/payment-checkout-context';
import {
  groupLinesByTenant,
  placeOrder,
  useCart,
  useServerCartSync,
  validateServerCart,
} from '../../lib/cart';
import { ROUTES } from '../../shell/nav';
import { AppErrorState } from '../../shared/components/app-error-state';
import {
  CheckoutContactForm,
  hasEmailFormat,
  type ContactFields,
} from './components/checkout-contact-form';
import { CheckoutPaymentSection, type PaymentMethod } from './components/checkout-payment-section';
import { CheckoutReview } from './components/checkout-review';
import { CheckoutShippingForm, type ShippingFields } from './components/checkout-shipping-form';
import { CheckoutStepper, type CheckoutStep } from './components/checkout-stepper';

import { EthiopianPhoneSchema } from '@spareparts/contracts/checkout';

/**
 * Checkout route (STOREUI12-034): contact, shipping, per-seller review,
 * and explicit multi-tenant order placement.
 *
 * @remarks
 * - Guests are first-class; no account is required.
 * - The server cart is the checkout authority. Before placement the cart
 *   is revalidated, and any drift blocks the explicit action.
 * - One order is created per seller tenant through the bulk checkout
 *   endpoint. Online payment is initiated only after order commitment;
 *   payment failure never implies order cancellation.
 */
export function CheckoutPage() {
  const navigate = useNavigate();
  const { lines, hydrated, itemCount, subtotal, clear } = useCart();
  const groups = useMemo(() => groupLinesByTenant(lines), [lines]);
  const [retryKey, setRetryKey] = useState(0);
  const { validation, staleDiffs, unsyncedOutcomes, syncError, checking, hasDiffs, serverReady } =
    useServerCartSync(lines, hydrated, retryKey);

  const [step, setStep] = useState<CheckoutStep>('contact');
  const [contact, setContact] = useState<ContactFields>({ fullName: '', email: '', phone: '' });
  const [shipping, setShipping] = useState<ShippingFields>({
    street: '',
    city: '',
    state: '',
    subCity: '',
    woreda: '',
    country: 'ET',
    deliveryNotes: '',
  });
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash_on_delivery');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const submittingRef = useRef(false);
  const idempotencyKeyRef = useRef(globalThis.crypto?.randomUUID?.() ?? `checkout-${Date.now()}`);

  const contactValid =
    contact.fullName.trim().length > 0 &&
    hasEmailFormat(contact.email) &&
    EthiopianPhoneSchema.safeParse(contact.phone).success;
  const shippingValid =
    shipping.street.trim().length > 0 &&
    shipping.city.trim().length > 0 &&
    shipping.state.trim().length > 0;

  const placeOrders = async () => {
    if (submittingRef.current) return;
    setSubmitError(null);

    if (!serverReady || checking) {
      setSubmitError(new Error('Cart synchronization is still in progress. Please wait.'));
      return;
    }
    if (hasDiffs || validation?.checkoutReady === false) {
      setSubmitError(
        new Error(
          'Your cart changed since you added items. Return to the cart and confirm the update.',
        ),
      );
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      // Final non-mutating validation immediately before conversion.
      const finalReport = await validateServerCart();
      if (!finalReport.checkoutReady) {
        setRetryKey((key) => key + 1);
        throw new Error(
          'Cart validation changed before checkout. Review the cart and confirm the update.',
        );
      }

      const phoneNumber = EthiopianPhoneSchema.parse(contact.phone);
      const address = {
        street: shipping.street.trim(),
        city: shipping.city.trim(),
        state: shipping.state.trim(),
        country: 'ET',
        phoneNumber,
        ...(shipping.subCity.trim() ? { subCity: shipping.subCity.trim() } : {}),
        ...(shipping.woreda.trim() ? { woreda: shipping.woreda.trim() } : {}),
      };

      const result = await placeOrder({
        shippingAddress: address,
        billingAddress: address,
        idempotencyKey: idempotencyKeyRef.current,
        metadata: {
          paymentMethod,
          contactEmail: contact.email.trim(),
          contactName: contact.fullName.trim(),
          contactPhone: phoneNumber,
          ...(shipping.deliveryNotes.trim()
            ? { deliveryNotes: shipping.deliveryNotes.trim() }
            : {}),
        },
      });

      const onlinePayment = paymentMethod !== 'cash_on_delivery';
      const orderIds = result.orders.map((order) => order.id);
      const initialSessionKey = paymentSessionKey(idempotencyKeyRef.current);
      if (onlinePayment) {
        storePaymentCheckoutContexts(
          orderIds.map((orderId) => ({
            orderId,
            method: paymentMethod,
            sessionKey: initialSessionKey,
          })),
        );
      }

      let paymentInitiationFailed = false;
      if (onlinePayment && orderIds.length > 0) {
        try {
          await initiatePaymentSession({
            orderIds,
            method: paymentMethod,
            idempotencyKey: initialSessionKey,
          });
        } catch {
          paymentInitiationFailed = true;
        }
      }

      clear();
      const query = `orders=${encodeURIComponent(orderIds.join(','))}${onlinePayment ? '&payment=1' : ''}`;
      void navigate(
        `${paymentInitiationFailed ? ROUTES.checkoutFailure : ROUTES.checkoutSuccess}?${query}`,
      );
    } catch (error) {
      setSubmitError(normalizeApiError(error));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (lines.length === 0) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">Your cart is empty</h1>
        <p className="text-sm text-muted-foreground">Add parts before checking out.</p>
        <Button asChild className="mt-2">
          <Link to={ROUTES.home}>Browse parts</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Checkout</h1>
        <CheckoutStepper current={step} />
      </div>

      {syncError !== null && (
        <AppErrorState
          error={syncError}
          title="Checkout validation unavailable"
          onRetry={() => setRetryKey((key) => key + 1)}
        />
      )}
      {submitError !== null && (
        <AppErrorState error={submitError} title="Could not place the order" />
      )}
      {(staleDiffs.length > 0 || unsyncedOutcomes.length > 0) && (
        <div role="alert" className="rounded-lg border border-warning/50 bg-warning/10 p-4">
          <h2 className="text-sm font-semibold text-foreground">Cart confirmation required</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Some items changed or could not be synchronized. Return to the cart and confirm the
            update before placing an order.
          </p>
          <Button asChild size="sm" variant="outline" className="mt-3">
            <Link to={ROUTES.cart}>Review cart</Link>
          </Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
        <div className="flex flex-col gap-6">
          {step === 'contact' && (
            <>
              <CheckoutContactForm
                values={contact}
                onChange={(patch) => setContact((prev) => ({ ...prev, ...patch }))}
              />
              <div className="flex sm:justify-end">
                <Button
                  disabled={!contactValid}
                  onClick={() => setStep('shipping')}
                  className="min-h-11 w-full text-sm sm:min-h-10 sm:w-auto"
                >
                  Continue to shipping
                </Button>
              </div>
            </>
          )}

          {step === 'shipping' && (
            <>
              <CheckoutShippingForm
                values={shipping}
                onChange={(patch) => setShipping((prev) => ({ ...prev, ...patch }))}
              />
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <Button
                  variant="outline"
                  onClick={() => setStep('contact')}
                  className="min-h-11 flex-1 text-sm sm:min-h-10 sm:flex-initial"
                >
                  Back
                </Button>
                <Button
                  disabled={!shippingValid}
                  onClick={() => setStep('review')}
                  className="min-h-11 flex-1 text-sm sm:min-h-10 sm:flex-initial"
                >
                  Review order
                </Button>
              </div>
            </>
          )}

          {step === 'review' && (
            <>
              <CheckoutPaymentSection value={paymentMethod} onChange={setPaymentMethod} />
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                <Button
                  variant="outline"
                  onClick={() => setStep('shipping')}
                  disabled={submitting}
                  className="min-h-11 flex-1 text-sm sm:min-h-10 sm:flex-initial"
                >
                  Back
                </Button>
                <Button
                  onClick={placeOrders}
                  disabled={
                    submitting ||
                    checking ||
                    !serverReady ||
                    hasDiffs ||
                    validation?.checkoutReady === false
                  }
                  className="min-h-11 flex-1 text-sm sm:min-h-10 sm:flex-initial"
                >
                  {submitting
                    ? 'Placing order…'
                    : checking
                      ? 'Validating cart…'
                      : paymentMethod === 'cash_on_delivery'
                        ? `Place ${groups.length > 1 ? `${groups.length} orders` : 'order'}`
                        : `Place ${groups.length > 1 ? `${groups.length} orders` : 'order'} and start payment`}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Placing an order creates a separate order for each seller. Online payment starts
                only after those orders exist; payment failure never cancels them.
              </p>
            </>
          )}
        </div>

        <aside className="lg:sticky lg:top-20">
          <CheckoutReview groups={groups} itemCount={itemCount} subtotal={subtotal} />
        </aside>
      </div>
    </div>
  );
}
