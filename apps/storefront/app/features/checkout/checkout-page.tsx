import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Button } from '@spareparts/ui/components/ui/button';
import { toast } from '@spareparts/ui/components/ui/sonner';
import type { CustomerAddress } from '@spareparts/contracts/customer';
import { ApiError, normalizeApiError } from '../../lib/api';
import { useCustomer } from '../../lib/auth/customer-context';
import {
  buildCheckoutPersistencePlan,
  persistCheckoutDetails,
  type CheckoutAddressPersistenceChoice,
  type CheckoutContactPersistenceChoice,
} from '../../lib/customer/checkout-continuity';
import { fetchCustomerAddresses, fetchCustomerProfile } from '../../lib/customer/customer-client';
import { storeGuestCheckoutContinuity } from '../../lib/customer/guest-order-continuity';
import { queryKeys } from '../../lib/query';
import {
  fetchPaymentMethods,
  initiatePaymentSession,
  paymentSessionKey,
} from '../../lib/payment/payment-client';
import { storePaymentCheckoutContexts } from '../../lib/payment/payment-checkout-context';
import {
  fetchCheckoutQuote,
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
import {
  CheckoutSaveDetailsPanel,
  checkoutPersistenceCreatesAddress,
} from './components/checkout-save-details';
import { CheckoutShippingForm, type ShippingFields } from './components/checkout-shipping-form';
import { CheckoutStepper, type CheckoutStep } from './components/checkout-stepper';

import { EthiopianPhoneSchema } from '@spareparts/contracts/checkout';

function shippingFieldsFromAddress(address: CustomerAddress): ShippingFields {
  return {
    street: address.street,
    city: address.city,
    state: address.state,
    subCity: address.subCity ?? '',
    woreda: address.woreda ?? '',
    country: 'ET',
    deliveryNotes: address.deliveryNotes ?? '',
  };
}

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
  const queryClient = useQueryClient();
  const { status: authStatus, isAuthenticated, session } = useCustomer();
  const { lines, hydrated, itemCount, subtotal, clear } = useCart();
  const groups = useMemo(() => groupLinesByTenant(lines), [lines]);
  const [retryKey, setRetryKey] = useState(0);
  const { validation, staleDiffs, unsyncedOutcomes, syncError, checking, hasDiffs, serverReady } =
    useServerCartSync(lines, hydrated, retryKey);

  const accountId = session?.accountId ?? 'me';
  const profileQuery = useQuery({
    queryKey: queryKeys.customerProfile(accountId),
    enabled: isAuthenticated,
    queryFn: ({ signal }) => fetchCustomerProfile(signal),
  });
  const addressesQuery = useQuery({
    queryKey: queryKeys.customerAddresses(accountId),
    enabled: isAuthenticated,
    queryFn: ({ signal }) => fetchCustomerAddresses(signal),
  });
  const paymentMethodsQuery = useQuery({
    queryKey: queryKeys.paymentMethods(),
    queryFn: ({ signal }) => fetchPaymentMethods(signal),
  });
  const cartQuoteCacheKey = useMemo(
    () =>
      lines
        .map(
          (line) =>
            `${line.tenantId}:${line.catalogVariantId}:${line.quantity}:${line.observedUnitPrice}`,
        )
        .sort()
        .join('|'),
    [lines],
  );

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
  // A selected online method can become unavailable if provider capabilities
  // change while checkout is open; fall back to cash on delivery.
  useEffect(() => {
    if (
      paymentMethod !== 'cash_on_delivery' &&
      paymentMethodsQuery.data &&
      !paymentMethodsQuery.data.methods.includes(paymentMethod)
    ) {
      setPaymentMethod('cash_on_delivery');
    }
  }, [paymentMethod, paymentMethodsQuery.data]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [saveForNext, setSaveForNext] = useState(false);
  const [contactPersistenceChoice, setContactPersistenceChoice] =
    useState<CheckoutContactPersistenceChoice>('keep');
  const [addressPersistenceChoice, setAddressPersistenceChoice] =
    useState<CheckoutAddressPersistenceChoice>('new');
  const [newAddressLabel, setNewAddressLabel] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const submittingRef = useRef(false);
  const contactEditedFieldsRef = useRef<Set<keyof ContactFields>>(new Set());
  const shippingEditedFieldsRef = useRef<Set<keyof ShippingFields>>(new Set());
  const contactPrefillAppliedRef = useRef(false);
  const shippingPrefillAppliedRef = useRef(false);
  const idempotencyKeyRef = useRef(globalThis.crypto?.randomUUID?.() ?? `checkout-${Date.now()}`);
  const quoteQuery = useQuery({
    queryKey: [...queryKeys.checkoutQuote(accountId), cartQuoteCacheKey],
    enabled: step === 'review' && serverReady && lines.length > 0,
    staleTime: 0,
    refetchOnMount: 'always',
    queryFn: ({ signal }) => fetchCheckoutQuote(signal),
  });

  useEffect(() => {
    if (!isAuthenticated || !session?.label || contactEditedFieldsRef.current.has('email')) return;
    setContact((current) => ({ ...current, email: current.email || session.label || '' }));
  }, [isAuthenticated, session?.label]);

  useEffect(() => {
    if (!isAuthenticated || contactPrefillAppliedRef.current || !profileQuery.isSuccess) return;
    const profile = profileQuery.data.profile;
    setContact((current) => ({
      ...current,
      fullName:
        contactEditedFieldsRef.current.has('fullName') || current.fullName.trim()
          ? current.fullName
          : (profile?.displayName ?? current.fullName),
      phone:
        contactEditedFieldsRef.current.has('phone') || current.phone.trim()
          ? current.phone
          : (profile?.phone ?? current.phone),
    }));
    contactPrefillAppliedRef.current = true;
  }, [isAuthenticated, profileQuery.isSuccess, profileQuery.data]);

  useEffect(() => {
    if (!isAuthenticated || shippingPrefillAppliedRef.current || !addressesQuery.isSuccess) return;
    const defaultAddress = addressesQuery.data.addresses.find((address) => address.isDefault);
    if (defaultAddress) {
      setShipping((current) => {
        const prefilled = shippingFieldsFromAddress(defaultAddress);
        return {
          street:
            shippingEditedFieldsRef.current.has('street') || current.street.trim()
              ? current.street
              : prefilled.street,
          city:
            shippingEditedFieldsRef.current.has('city') || current.city.trim()
              ? current.city
              : prefilled.city,
          state:
            shippingEditedFieldsRef.current.has('state') || current.state.trim()
              ? current.state
              : prefilled.state,
          subCity: shippingEditedFieldsRef.current.has('subCity')
            ? current.subCity
            : prefilled.subCity,
          woreda: shippingEditedFieldsRef.current.has('woreda') ? current.woreda : prefilled.woreda,
          country: 'ET',
          deliveryNotes: shippingEditedFieldsRef.current.has('deliveryNotes')
            ? current.deliveryNotes
            : prefilled.deliveryNotes,
        };
      });
      setSelectedAddressId(defaultAddress.id);
    }
    shippingPrefillAppliedRef.current = true;
  }, [isAuthenticated, addressesQuery.isSuccess, addressesQuery.data]);

  useEffect(() => {
    if (!isAuthenticated) setSaveForNext(false);
  }, [isAuthenticated]);

  const updateContact = (patch: Partial<ContactFields>) => {
    for (const key of Object.keys(patch) as Array<keyof ContactFields>) {
      contactEditedFieldsRef.current.add(key);
    }
    setContact((current) => ({ ...current, ...patch }));
  };
  const updateShipping = (patch: Partial<ShippingFields>) => {
    for (const key of Object.keys(patch) as Array<keyof ShippingFields>) {
      shippingEditedFieldsRef.current.add(key);
    }
    setShipping((current) => ({ ...current, ...patch }));
  };
  const chooseSavedAddress = (addressId: string) => {
    const address = addressesQuery.data?.addresses.find((candidate) => candidate.id === addressId);
    if (!address) return;
    setSelectedAddressId(address.id);
    setAddressPersistenceChoice('new');
    setShipping(shippingFieldsFromAddress(address));
    shippingPrefillAppliedRef.current = true;
  };

  const savedProfile = profileQuery.data?.profile ?? null;
  const savedAddresses = useMemo(() => addressesQuery.data?.addresses ?? [], [addressesQuery.data]);
  const savedDetailsLoading =
    isAuthenticated && (profileQuery.isPending || addressesQuery.isPending);
  const savedDetailsUnavailable =
    isAuthenticated && (profileQuery.isError || addressesQuery.isError);
  const persistenceCreatesAddress = checkoutPersistenceCreatesAddress({
    addresses: savedAddresses,
    selectedAddressId,
    contact,
    shipping,
    addressChoice: addressPersistenceChoice,
  });
  const persistenceValid =
    !isAuthenticated ||
    !saveForNext ||
    !persistenceCreatesAddress ||
    newAddressLabel.trim().length > 0;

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
    if (!persistenceValid) {
      setSubmitError(new Error('Enter an address label or turn off saving for next time.'));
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

      const reviewedQuoteFingerprint = quoteQuery.data?.quoteFingerprint;
      if (!reviewedQuoteFingerprint) {
        throw new Error(
          'The server checkout quote is still unavailable. Calculate it before placing the order.',
        );
      }
      const refreshedQuote = await quoteQuery.refetch();
      if (refreshedQuote.error || !refreshedQuote.data) {
        throw normalizeApiError(
          refreshedQuote.error,
          'The server checkout quote is unavailable. Calculate it before placing the order.',
        );
      }
      if (refreshedQuote.data.quoteFingerprint !== reviewedQuoteFingerprint) {
        throw new Error('Checkout amounts changed. Review the updated quote and confirm it again.');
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

      const persistencePlan =
        isAuthenticated && saveForNext && !savedDetailsLoading && !savedDetailsUnavailable
          ? buildCheckoutPersistencePlan({
              profile: savedProfile,
              addresses: savedAddresses,
              selectedAddressId,
              contact,
              shipping,
              contactChoice: contactPersistenceChoice,
              addressChoice: addressPersistenceChoice,
              newAddressLabel,
            })
          : null;

      const result = await placeOrder({
        shippingAddress: address,
        billingAddress: address,
        idempotencyKey: idempotencyKeyRef.current,
        quoteFingerprint: refreshedQuote.data.quoteFingerprint,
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

      // The order is committed at this point. Preference persistence is a
      // separate best-effort consequence and must never redefine the order
      // outcome or rewrite the immutable order address snapshots.
      if (
        persistencePlan &&
        (persistencePlan.profile || persistencePlan.createAddress || persistencePlan.updateAddress)
      ) {
        try {
          await persistCheckoutDetails(persistencePlan);
        } catch {
          toast.warning(
            'Your order was placed, but these details could not be saved for next time.',
          );
        }
        await Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: queryKeys.customerProfile(accountId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.customerAddresses(accountId) }),
        ]);
      }

      const onlinePayment = paymentMethod !== 'cash_on_delivery';
      const orderIds = result.orders.map((order) => order.id);
      if (!isAuthenticated) {
        // Guest checkout: remember the contact email in this tab so the
        // confirmation page can pre-fill optional account creation. The
        // orders remain guest-owned unless a later verified claim succeeds.
        storeGuestCheckoutContinuity(contact.email, orderIds);
      }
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
      if (error instanceof ApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.checkoutQuote(accountId) });
      }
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
        <Button asChild className="mt-2 min-h-10 px-4 text-sm">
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
          <Button asChild size="sm" variant="outline" className="text-sm mt-3">
            <Link to={ROUTES.cart}>Review cart</Link>
          </Button>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex flex-col gap-6">
          {step === 'contact' && (
            <>
              {authStatus === 'unavailable' ? (
                <p
                  role="status"
                  className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm text-foreground"
                >
                  Account details are unavailable right now. You can continue checkout as a guest.
                </p>
              ) : null}
              <CheckoutContactForm values={contact} onChange={updateContact} />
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
              {isAuthenticated ? (
                <section
                  aria-labelledby="checkout-saved-addresses"
                  className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5"
                >
                  <div>
                    <h2
                      id="checkout-saved-addresses"
                      className="text-sm font-semibold text-foreground"
                    >
                      Saved addresses
                    </h2>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Choose a saved address to fill the form. You can edit any field below for this
                      order; the saved address stays unchanged unless you choose otherwise at
                      review.
                    </p>
                  </div>
                  {addressesQuery.isPending ? (
                    <p className="text-xs text-muted-foreground">
                      Loading saved addresses. You can continue entering this order's address.
                    </p>
                  ) : null}
                  {addressesQuery.isError ? (
                    <p role="status" className="text-xs text-muted-foreground">
                      Saved addresses are unavailable right now. You can continue checkout without
                      them.
                    </p>
                  ) : null}
                  {savedAddresses.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {savedAddresses.map((address) => (
                        <Button
                          key={address.id}
                          type="button"
                          variant={selectedAddressId === address.id ? 'default' : 'outline'}
                          aria-pressed={selectedAddressId === address.id}
                          onClick={() => chooseSavedAddress(address.id)}
                          className="h-auto min-h-16 justify-start whitespace-normal px-3 py-2 text-left"
                        >
                          <span className="flex min-w-0 flex-col gap-1">
                            <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                              {address.label}
                              {address.isDefault ? <Badge variant="success">Default</Badge> : null}
                            </span>
                            <span className="text-xs font-normal opacity-80">
                              {address.street}, {address.city}
                            </span>
                          </span>
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </section>
              ) : null}
              <CheckoutShippingForm values={shipping} onChange={updateShipping} />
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
              <CheckoutPaymentSection
                value={paymentMethod}
                onChange={setPaymentMethod}
                availableMethods={paymentMethodsQuery.data?.methods ?? []}
              />
              {isAuthenticated ? (
                <CheckoutSaveDetailsPanel
                  profile={savedProfile}
                  addresses={savedAddresses}
                  selectedAddressId={selectedAddressId}
                  contact={contact}
                  shipping={shipping}
                  saveForNext={saveForNext}
                  onSaveForNextChange={setSaveForNext}
                  contactChoice={contactPersistenceChoice}
                  onContactChoiceChange={setContactPersistenceChoice}
                  addressChoice={addressPersistenceChoice}
                  onAddressChoiceChange={setAddressPersistenceChoice}
                  newAddressLabel={newAddressLabel}
                  onNewAddressLabelChange={setNewAddressLabel}
                  savedDetailsLoading={savedDetailsLoading}
                  savedDetailsUnavailable={savedDetailsUnavailable}
                />
              ) : null}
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
                    !persistenceValid ||
                    validation?.checkoutReady === false ||
                    quoteQuery.isFetching ||
                    quoteQuery.isError ||
                    // The customer must see the authoritative final total
                    // before committing; without a server quote there is no
                    // honest consent to the charge.
                    !quoteQuery.data
                  }
                  className="min-h-11 flex-1 text-sm sm:min-h-10 sm:flex-initial"
                >
                  {submitting
                    ? 'Placing order…'
                    : checking || quoteQuery.isFetching
                      ? 'Calculating quote…'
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
          <CheckoutReview
            groups={groups}
            itemCount={itemCount}
            subtotal={subtotal}
            quote={step === 'review' ? quoteQuery.data : undefined}
            quotePending={step === 'review' && quoteQuery.isFetching && !quoteQuery.data}
            quoteError={step === 'review' && quoteQuery.isError}
            onQuoteRetry={() => void quoteQuery.refetch()}
          />
        </aside>
      </div>
    </div>
  );
}
