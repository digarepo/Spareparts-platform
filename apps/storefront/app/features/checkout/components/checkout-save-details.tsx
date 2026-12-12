import type { CustomerAddress, CustomerProfile } from '@spareparts/contracts/customer';
import { Checkbox } from '@spareparts/ui/components/ui/checkbox';
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';

import {
  analyzeCheckoutPersistence,
  type CheckoutAddressPersistenceChoice,
  type CheckoutContactDetails,
  type CheckoutContactPersistenceChoice,
  type CheckoutShippingDetails,
} from '../../../lib/customer/checkout-continuity';

/** Returns whether the current choices will create a new saved address. */
export function checkoutPersistenceCreatesAddress({
  addresses,
  selectedAddressId,
  contact,
  shipping,
  addressChoice,
}: {
  addresses: CustomerAddress[];
  selectedAddressId: string | null;
  contact: CheckoutContactDetails;
  shipping: CheckoutShippingDetails;
  addressChoice: CheckoutAddressPersistenceChoice;
}): boolean {
  const analysis = analyzeCheckoutPersistence({
    profile: null,
    addresses,
    selectedAddressId,
    contact,
    shipping,
  });
  if (analysis.matchingAddress) return false;
  return !(
    analysis.selectedAddress &&
    analysis.selectedAddressDiffers &&
    addressChoice === 'update-selected'
  );
}

/** Consent controls for persisting checkout details as customer preferences. */
export function CheckoutSaveDetailsPanel({
  profile,
  addresses,
  selectedAddressId,
  contact,
  shipping,
  saveForNext,
  onSaveForNextChange,
  contactChoice,
  onContactChoiceChange,
  addressChoice,
  onAddressChoiceChange,
  newAddressLabel,
  onNewAddressLabelChange,
  savedDetailsLoading,
  savedDetailsUnavailable,
}: {
  profile: CustomerProfile | null;
  addresses: CustomerAddress[];
  selectedAddressId: string | null;
  contact: CheckoutContactDetails;
  shipping: CheckoutShippingDetails;
  saveForNext: boolean;
  onSaveForNextChange: (checked: boolean) => void;
  contactChoice: CheckoutContactPersistenceChoice;
  onContactChoiceChange: (value: CheckoutContactPersistenceChoice) => void;
  addressChoice: CheckoutAddressPersistenceChoice;
  onAddressChoiceChange: (value: CheckoutAddressPersistenceChoice) => void;
  newAddressLabel: string;
  onNewAddressLabelChange: (value: string) => void;
  savedDetailsLoading: boolean;
  savedDetailsUnavailable: boolean;
}) {
  const analysis = analyzeCheckoutPersistence({
    profile,
    addresses,
    selectedAddressId,
    contact,
    shipping,
  });
  const createsAddress = checkoutPersistenceCreatesAddress({
    addresses,
    selectedAddressId,
    contact,
    shipping,
    addressChoice,
  });
  const choicesUnavailable = savedDetailsLoading || savedDetailsUnavailable;
  const labelInvalid = saveForNext && createsAddress && newAddressLabel.trim().length === 0;

  return (
    <FieldSet className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <FieldLegend className="text-sm font-semibold text-foreground">
        Save for next time
      </FieldLegend>
      <div className="flex items-start gap-3">
        <Checkbox
          id="save-checkout-details"
          checked={saveForNext}
          disabled={choicesUnavailable}
          onCheckedChange={(checked) => onSaveForNextChange(checked === true)}
          aria-describedby="save-checkout-details-description"
          className="mt-0.5"
        />
        <Field className="min-w-0">
          <FieldLabel htmlFor="save-checkout-details" className="text-sm font-medium">
            Save this information for next time
          </FieldLabel>
          <FieldDescription id="save-checkout-details-description">
            Your account preferences change only after the order is placed. This order keeps the
            details shown in this checkout.
          </FieldDescription>
        </Field>
      </div>

      {savedDetailsLoading ? (
        <p className="text-xs text-muted-foreground">
          Checking your saved details. You can continue checkout without saving them.
        </p>
      ) : null}
      {savedDetailsUnavailable ? (
        <p role="status" className="text-xs text-muted-foreground">
          Saved details are unavailable right now. You can continue checkout without saving them.
        </p>
      ) : null}

      {saveForNext && !choicesUnavailable ? (
        <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-3">
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-foreground">Contact details</h3>
            {analysis.profileOverwriteRequired ? (
              <>
                <p className="text-xs text-muted-foreground">
                  These checkout details differ from your saved profile. Choose whether checkout
                  should replace the saved details.
                </p>
                <FieldLabel htmlFor="contact-persistence-choice">Saved contact choice</FieldLabel>
                <Select
                  value={contactChoice}
                  onValueChange={(value) =>
                    onContactChoiceChange(value as CheckoutContactPersistenceChoice)
                  }
                >
                  <SelectTrigger
                    id="contact-persistence-choice"
                    className="min-h-11 w-full sm:min-h-9"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="keep">Keep saved contact details unchanged</SelectItem>
                    <SelectItem value="update">Update saved contact details</SelectItem>
                  </SelectContent>
                </Select>
              </>
            ) : profile ? (
              <p className="text-xs text-muted-foreground">
                {analysis.profileMatches
                  ? 'These contact details already match your profile.'
                  : 'Missing contact details will be added to your profile.'}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                A customer profile will be created with these contact details.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-foreground">Delivery address</h3>
            {analysis.matchingAddress ? (
              <p className="text-xs text-muted-foreground">
                This checkout already matches {analysis.matchingAddress.label}. No duplicate address
                will be saved.
              </p>
            ) : analysis.selectedAddress && analysis.selectedAddressDiffers ? (
              <>
                <p className="text-xs text-muted-foreground">
                  These checkout details differ from {analysis.selectedAddress.label}. Choose
                  whether to keep that saved address unchanged or update it.
                </p>
                <FieldLabel htmlFor="address-persistence-choice">Saved address choice</FieldLabel>
                <Select
                  value={addressChoice}
                  onValueChange={(value) =>
                    onAddressChoiceChange(value as CheckoutAddressPersistenceChoice)
                  }
                >
                  <SelectTrigger
                    id="address-persistence-choice"
                    className="min-h-11 w-full sm:min-h-9"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="new">Save as a new address</SelectItem>
                    <SelectItem value="update-selected">
                      Update {analysis.selectedAddress.label} with these details
                    </SelectItem>
                  </SelectContent>
                </Select>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                This checkout address will be saved as a new address.
              </p>
            )}

            {createsAddress ? (
              <Field>
                <FieldLabel htmlFor="checkout-new-address-label">Address label</FieldLabel>
                <Input
                  id="checkout-new-address-label"
                  className="min-h-11 sm:min-h-9"
                  maxLength={60}
                  value={newAddressLabel}
                  aria-invalid={labelInvalid}
                  aria-describedby="checkout-new-address-label-hint"
                  onChange={(event) => onNewAddressLabelChange(event.target.value)}
                  placeholder="Home"
                />
                <FieldDescription id="checkout-new-address-label-hint">
                  {labelInvalid
                    ? 'Enter a label to save this address.'
                    : 'Use a short label such as Home or Office.'}
                </FieldDescription>
              </Field>
            ) : null}
          </div>
        </div>
      ) : null}
    </FieldSet>
  );
}
