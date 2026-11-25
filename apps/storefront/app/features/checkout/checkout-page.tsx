import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { Button } from '@spareparts/ui';
import { api, ApiError } from '../../lib/api';
import { useCart, groupLinesByTenant } from '../../lib/cart';
import { useCustomer } from '../../lib/auth/customer-context';
import { ROUTES } from '../../shell/nav';
import {
  CheckoutStepper,
  type CheckoutStep,
} from './components/checkout-stepper';
import {
  CheckoutContactForm,
  type ContactFields,
} from './components/checkout-contact-form';
import {
  CheckoutShippingForm,
  type ShippingFields,
} from './components/checkout-shipping-form';
import { CheckoutReview } from './components/checkout-review';
import {
  CheckoutPaymentSection,
  type PaymentMethod,
} from './components/checkout-payment-section';

/**
 * Guest-first checkout (STOREUI12-090, boundary per STOREUI12-007/008).
 *
 * @remarks
 * - **Scope:** checkout feature.
 * - **Invariants:** cart is intent; an order is created only by the
 *   explicit "Place order" action at the review step — never implicitly.
 *   Payment method is declared intent only; guests check out without an
 *   account (email required for order contact).
 */
export function CheckoutPage() {
  const { lines, itemCount, subtotal, sessionId, clear } = useCart();
  const { isAuthenticated } = useCustomer();
  const groups = useMemo(() => groupLinesByTenant(lines), [lines]);
  const navigate = useNavigate();

  const [step, setStep] = useState<CheckoutStep>('contact');
  const [contact, setContact] = useState<ContactFields>({
    fullName: '',
    email: '',
    phone: '',
  });
  const [shipping, setShipping] = useState<ShippingFields>({
    street: '',
    city: '',
    subCity: '',
    woreda: '',
    country: 'ET',
    deliveryNotes: '',
  });
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>('cash_on_delivery');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<ApiError | null>(null);

  if (lines.length === 0) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">
          Nothing to check out
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Add parts to your cart first.
        </p>
        <Button asChild className="mt-4">
          <Link to={ROUTES.home}>Browse parts</Link>
        </Button>
      </div>
    );
  }

  const contactValid =
    contact.fullName.trim() !== '' &&
    contact.phone.trim() !== '' &&
    /^\S+@\S+\.\S+$/.test(contact.email);
  const shippingValid =
    shipping.street.trim() !== '' && shipping.city.trim() !== '';

  const placeOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    try {
      const address = {
        street: shipping.street,
        city: shipping.city,
        state: shipping.city,
        subCity: shipping.subCity || undefined,
        woreda: shipping.woreda || undefined,
        country: shipping.country,
      };
      const order = await api.post<{ id: string }>(
        `/checkout/${sessionId}`,
        {
          shippingAddress: address,
          billingAddress: address,
          metadata: {
            paymentMethod,
            deliveryNotes: shipping.deliveryNotes || undefined,
            guestContact: {
              fullName: contact.fullName,
              email: contact.email,
              phone: contact.phone,
            },
          },
        },
        {},
      );
      clear();
      await navigate(ROUTES.checkoutSuccess(order.id));
    } catch (error) {
      setSubmitError(
        error instanceof ApiError
          ? error
          : new ApiError({
              status: 500,
              code: 'CHECKOUT_FAILED',
              message: 'Checkout failed unexpectedly',
            }),
      );
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Checkout
        </h1>
        <CheckoutStepper current={step} />
      </div>

      {!isAuthenticated && step === 'contact' && (
        <p className="rounded-md border border-info/40 bg-info/10 px-3 py-2 text-xs text-foreground">
          You're checking out as a guest.{' '}
          <Link to={ROUTES.account} className="underline">
            Sign in
          </Link>{' '}
          to track orders and save your details.
        </p>
      )}

      <form onSubmit={placeOrder} className="flex flex-col gap-6">
        {step === 'contact' && (
          <>
            <CheckoutContactForm
              values={contact}
              onChange={(p) => setContact((prev) => ({ ...prev, ...p }))}
            />
            <div className="flex justify-end">
              <Button
                type="button"
                disabled={!contactValid}
                onClick={() => setStep('shipping')}
                className="h-10"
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
              onChange={(p) => setShipping((prev) => ({ ...prev, ...p }))}
            />
            <div className="flex justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep('contact')}
                className="h-10"
              >
                Back
              </Button>
              <Button
                type="button"
                disabled={!shippingValid}
                onClick={() => setStep('review')}
                className="h-10"
              >
                Review order
              </Button>
            </div>
          </>
        )}

        {step === 'review' && (
          <>
            <CheckoutReview
              groups={groups}
              itemCount={itemCount}
              subtotal={subtotal}
            />

            <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
              <CheckoutPaymentSection
                value={paymentMethod}
                onChange={setPaymentMethod}
              />
            </div>

            {submitError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground"
              >
                <p className="font-medium">Couldn't place your order.</p>
                <p className="mt-0.5 text-muted-foreground">
                  {submitError.message}
                  {submitError.correlationId && (
                    <span className="mt-1 block font-mono">
                      Ref: {submitError.correlationId}
                    </span>
                  )}
                </p>
              </div>
            )}

            <div className="flex justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep('shipping')}
                className="h-10"
              >
                Back
              </Button>
              <Button type="submit" disabled={submitting} className="h-10">
                {submitting ? 'Placing order…' : 'Place order'}
              </Button>
            </div>
            <p className="text-center text-[0.625rem] text-muted-foreground">
              Placing an order creates a purchase obligation with each seller
              above.
            </p>
          </>
        )}
      </form>
    </div>
  );
}
