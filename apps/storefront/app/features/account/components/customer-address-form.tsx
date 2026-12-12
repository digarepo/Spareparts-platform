import { useId, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { z } from 'zod';

import { Button } from '@spareparts/ui/components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { Textarea } from '@spareparts/ui/components/ui/textarea';
import {
  CustomerAddressCreateSchema,
  type CustomerAddress,
  type CustomerAddressCreate,
} from '@spareparts/contracts/customer';

import { ApiError, ContractValidationError } from '../../../lib/api';
import {
  createCustomerAddress,
  updateCustomerAddress,
} from '../../../lib/customer/customer-client';
import { queryKeys } from '../../../lib/query';

type AddressFieldErrors = Partial<
  Record<
    | 'label'
    | 'recipientName'
    | 'recipientPhone'
    | 'city'
    | 'state'
    | 'subCity'
    | 'woreda'
    | 'street'
    | 'deliveryNotes',
    string
  >
>;

function addressErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_ERROR') {
      return 'We could not connect. Check your connection and try again.';
    }
    if (error.status === 400) return 'Check the address details and try again.';
    if (error.isNotFound) return 'This saved address is no longer available. Refresh the list.';
    if (error.isRateLimited) return 'Too many attempts. Wait a moment and try again.';
  }
  if (error instanceof ContractValidationError) {
    return 'The address response could not be read. Try again.';
  }
  return 'We could not save the address right now. Try again.';
}

/** Accessible create/edit form for one customer-owned saved address. */
export function CustomerAddressForm({
  accountId,
  address,
  onCancel,
  onSaved,
}: {
  accountId: string;
  address: CustomerAddress | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const formId = useId();
  const labelRef = useRef<HTMLInputElement>(null);
  const recipientNameRef = useRef<HTMLInputElement>(null);
  const recipientPhoneRef = useRef<HTMLInputElement>(null);
  const cityRef = useRef<HTMLInputElement>(null);
  const stateRef = useRef<HTMLInputElement>(null);
  const streetRef = useRef<HTMLInputElement>(null);
  const subCityRef = useRef<HTMLInputElement>(null);
  const woredaRef = useRef<HTMLInputElement>(null);
  const deliveryNotesRef = useRef<HTMLTextAreaElement>(null);

  const [label, setLabel] = useState(address?.label ?? '');
  const [recipientName, setRecipientName] = useState(address?.recipientName ?? '');
  const [recipientPhone, setRecipientPhone] = useState(address?.recipientPhone ?? '');
  const [city, setCity] = useState(address?.city ?? '');
  const [state, setState] = useState(address?.state ?? '');
  const [subCity, setSubCity] = useState(address?.subCity ?? '');
  const [woreda, setWoreda] = useState(address?.woreda ?? '');
  const [street, setStreet] = useState(address?.street ?? '');
  const [deliveryNotes, setDeliveryNotes] = useState(address?.deliveryNotes ?? '');
  const [fieldErrors, setFieldErrors] = useState<AddressFieldErrors>({});

  const mutation = useMutation({
    mutationFn: async (input: CustomerAddressCreate) => {
      if (address) return updateCustomerAddress(address.id, input);
      return createCustomerAddress(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.customerAddresses(accountId) });
      onSaved();
    },
  });

  function clearFieldError(field: keyof AddressFieldErrors) {
    if (!fieldErrors[field]) return;
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
  }

  function errorId(field: keyof AddressFieldErrors) {
    return `${formId}-${field}-error`;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.isPending) return;

    const parsed = CustomerAddressCreateSchema.safeParse({
      label,
      recipientName,
      recipientPhone,
      country: 'ET',
      city,
      state,
      subCity: subCity.trim() ? subCity.trim() : null,
      woreda: woreda.trim() ? woreda.trim() : null,
      street,
      deliveryNotes: deliveryNotes.trim() ? deliveryNotes.trim() : null,
    });
    if (!parsed.success) {
      const flattened = z.flattenError(parsed.error).fieldErrors as Record<string, string[]>;
      const errors: AddressFieldErrors = {
        label: flattened.label?.[0],
        recipientName: flattened.recipientName?.[0],
        recipientPhone: flattened.recipientPhone?.[0],
        city: flattened.city?.[0],
        state: flattened.state?.[0],
        subCity: flattened.subCity?.[0],
        woreda: flattened.woreda?.[0],
        street: flattened.street?.[0],
        deliveryNotes: flattened.deliveryNotes?.[0],
      };
      setFieldErrors(errors);
      if (errors.label) labelRef.current?.focus();
      else if (errors.recipientName) recipientNameRef.current?.focus();
      else if (errors.recipientPhone) recipientPhoneRef.current?.focus();
      else if (errors.street) streetRef.current?.focus();
      else if (errors.city) cityRef.current?.focus();
      else if (errors.state) stateRef.current?.focus();
      else if (errors.subCity) subCityRef.current?.focus();
      else if (errors.woreda) woredaRef.current?.focus();
      else deliveryNotesRef.current?.focus();
      return;
    }

    setFieldErrors({});
    await mutation.mutateAsync(parsed.data).catch(() => undefined);
  }

  const editing = address !== null;

  return (
    <form
      noValidate
      onSubmit={(event) => void onSubmit(event)}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(fieldErrors.label)}>
            <FieldLabel htmlFor={`${formId}-label`}>Address label</FieldLabel>
            <Input
              ref={labelRef}
              id={`${formId}-label`}
              required
              className="min-h-11 sm:min-h-9"
              maxLength={60}
              placeholder="Home"
              aria-invalid={Boolean(fieldErrors.label)}
              aria-describedby={fieldErrors.label ? errorId('label') : undefined}
              disabled={mutation.isPending}
              value={label}
              onChange={(event) => {
                setLabel(event.target.value);
                clearFieldError('label');
              }}
            />
            {fieldErrors.label ? (
              <FieldError id={errorId('label')} className="text-xs text-destructive">
                {fieldErrors.label}
              </FieldError>
            ) : null}
          </Field>
          <Field data-invalid={Boolean(fieldErrors.recipientName)}>
            <FieldLabel htmlFor={`${formId}-recipientName`}>Recipient name</FieldLabel>
            <Input
              ref={recipientNameRef}
              id={`${formId}-recipientName`}
              required
              className="min-h-11 sm:min-h-9"
              autoComplete="name"
              maxLength={120}
              aria-invalid={Boolean(fieldErrors.recipientName)}
              aria-describedby={fieldErrors.recipientName ? errorId('recipientName') : undefined}
              disabled={mutation.isPending}
              value={recipientName}
              onChange={(event) => {
                setRecipientName(event.target.value);
                clearFieldError('recipientName');
              }}
            />
            {fieldErrors.recipientName ? (
              <FieldError id={errorId('recipientName')} className="text-xs text-destructive">
                {fieldErrors.recipientName}
              </FieldError>
            ) : null}
          </Field>
        </div>

        <Field data-invalid={Boolean(fieldErrors.recipientPhone)}>
          <FieldLabel htmlFor={`${formId}-recipientPhone`}>Recipient phone</FieldLabel>
          <Input
            ref={recipientPhoneRef}
            id={`${formId}-recipientPhone`}
            required
            className="min-h-11 sm:min-h-9"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            aria-invalid={Boolean(fieldErrors.recipientPhone)}
            aria-describedby={
              fieldErrors.recipientPhone
                ? `${formId}-phone-hint ${errorId('recipientPhone')}`
                : `${formId}-phone-hint`
            }
            disabled={mutation.isPending}
            value={recipientPhone}
            onChange={(event) => {
              setRecipientPhone(event.target.value);
              clearFieldError('recipientPhone');
            }}
          />
          <FieldDescription id={`${formId}-phone-hint`}>
            Use an Ethiopian mobile number such as 0911223344. It is saved in international format.
          </FieldDescription>
          {fieldErrors.recipientPhone ? (
            <FieldError id={errorId('recipientPhone')} className="text-xs text-destructive">
              {fieldErrors.recipientPhone}
            </FieldError>
          ) : null}
        </Field>

        <Field data-invalid={Boolean(fieldErrors.street)}>
          <FieldLabel htmlFor={`${formId}-street`}>Street address</FieldLabel>
          <Input
            ref={streetRef}
            id={`${formId}-street`}
            required
            className="min-h-11 sm:min-h-9"
            autoComplete="street-address"
            maxLength={200}
            aria-invalid={Boolean(fieldErrors.street)}
            aria-describedby={fieldErrors.street ? errorId('street') : undefined}
            disabled={mutation.isPending}
            value={street}
            onChange={(event) => {
              setStreet(event.target.value);
              clearFieldError('street');
            }}
          />
          {fieldErrors.street ? (
            <FieldError id={errorId('street')} className="text-xs text-destructive">
              {fieldErrors.street}
            </FieldError>
          ) : null}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field data-invalid={Boolean(fieldErrors.city)}>
            <FieldLabel htmlFor={`${formId}-city`}>City</FieldLabel>
            <Input
              ref={cityRef}
              id={`${formId}-city`}
              required
              className="min-h-11 sm:min-h-9"
              maxLength={100}
              aria-invalid={Boolean(fieldErrors.city)}
              aria-describedby={fieldErrors.city ? errorId('city') : undefined}
              disabled={mutation.isPending}
              value={city}
              onChange={(event) => {
                setCity(event.target.value);
                clearFieldError('city');
              }}
            />
            {fieldErrors.city ? (
              <FieldError id={errorId('city')} className="text-xs text-destructive">
                {fieldErrors.city}
              </FieldError>
            ) : null}
          </Field>
          <Field data-invalid={Boolean(fieldErrors.state)}>
            <FieldLabel htmlFor={`${formId}-state`}>State or region</FieldLabel>
            <Input
              ref={stateRef}
              id={`${formId}-state`}
              required
              className="min-h-11 sm:min-h-9"
              maxLength={100}
              aria-invalid={Boolean(fieldErrors.state)}
              aria-describedby={fieldErrors.state ? errorId('state') : undefined}
              disabled={mutation.isPending}
              value={state}
              onChange={(event) => {
                setState(event.target.value);
                clearFieldError('state');
              }}
            />
            {fieldErrors.state ? (
              <FieldError id={errorId('state')} className="text-xs text-destructive">
                {fieldErrors.state}
              </FieldError>
            ) : null}
          </Field>
          <Field data-invalid={Boolean(fieldErrors.subCity)}>
            <FieldLabel htmlFor={`${formId}-subCity`}>Sub-city</FieldLabel>
            <Input
              ref={subCityRef}
              id={`${formId}-subCity`}
              className="min-h-11 sm:min-h-9"
              maxLength={100}
              aria-invalid={Boolean(fieldErrors.subCity)}
              aria-describedby={fieldErrors.subCity ? errorId('subCity') : undefined}
              disabled={mutation.isPending}
              value={subCity}
              onChange={(event) => {
                setSubCity(event.target.value);
                clearFieldError('subCity');
              }}
            />
            {fieldErrors.subCity ? (
              <FieldError id={errorId('subCity')} className="text-xs text-destructive">
                {fieldErrors.subCity}
              </FieldError>
            ) : null}
          </Field>
          <Field data-invalid={Boolean(fieldErrors.woreda)}>
            <FieldLabel htmlFor={`${formId}-woreda`}>Woreda</FieldLabel>
            <Input
              ref={woredaRef}
              id={`${formId}-woreda`}
              className="min-h-11 sm:min-h-9"
              maxLength={100}
              aria-invalid={Boolean(fieldErrors.woreda)}
              aria-describedby={fieldErrors.woreda ? errorId('woreda') : undefined}
              disabled={mutation.isPending}
              value={woreda}
              onChange={(event) => {
                setWoreda(event.target.value);
                clearFieldError('woreda');
              }}
            />
            {fieldErrors.woreda ? (
              <FieldError id={errorId('woreda')} className="text-xs text-destructive">
                {fieldErrors.woreda}
              </FieldError>
            ) : null}
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`${formId}-country`}>Country</FieldLabel>
            <Input
              id={`${formId}-country`}
              className="min-h-11 sm:min-h-9"
              value="Ethiopia"
              readOnly
              disabled={mutation.isPending}
            />
          </Field>
        </div>

        <Field data-invalid={Boolean(fieldErrors.deliveryNotes)}>
          <FieldLabel htmlFor={`${formId}-deliveryNotes`}>Delivery notes (optional)</FieldLabel>
          <Textarea
            ref={deliveryNotesRef}
            id={`${formId}-deliveryNotes`}
            rows={3}
            maxLength={500}
            aria-invalid={Boolean(fieldErrors.deliveryNotes)}
            aria-describedby={fieldErrors.deliveryNotes ? errorId('deliveryNotes') : undefined}
            disabled={mutation.isPending}
            value={deliveryNotes}
            onChange={(event) => {
              setDeliveryNotes(event.target.value);
              clearFieldError('deliveryNotes');
            }}
            className="min-h-20 bg-transparent text-sm"
            placeholder="Landmark, gate instructions, or preferred delivery time"
          />
          {fieldErrors.deliveryNotes ? (
            <FieldError id={errorId('deliveryNotes')} className="text-xs text-destructive">
              {fieldErrors.deliveryNotes}
            </FieldError>
          ) : null}
        </Field>

        {mutation.error ? (
          <FieldError className="text-sm text-destructive">
            {addressErrorMessage(mutation.error)}
          </FieldError>
        ) : null}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={mutation.isPending}
            className="min-h-11 sm:min-h-10"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={mutation.isPending}
            aria-busy={mutation.isPending}
            className="min-h-11 sm:min-h-10"
          >
            {mutation.isPending ? (
              <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
            ) : null}
            <span role="status">
              {mutation.isPending
                ? editing
                  ? 'Saving address…'
                  : 'Adding address…'
                : editing
                  ? 'Save address'
                  : 'Add address'}
            </span>
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
