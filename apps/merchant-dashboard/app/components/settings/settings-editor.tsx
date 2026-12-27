/**
 * Shared governed settings editor: one dialog system parameterized by the
 * settings section being edited.
 *
 * @remarks
 * - **Scope:** merchant-dashboard settings section routes.
 * - **Authority:** writes go through the governed settings mutation with an
 *   explicit reason and before/after recording; this hook never bypasses
 *   that contract.
 * - **Invariants:** compliance fields reset licensing verification until
 *   platform review; nothing is submitted without an explicit change and a
 *   reason of at least 10 characters.
 */

import { useState } from 'react';

import { Calendar } from '@spareparts/ui/components/ui/calendar';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@spareparts/ui/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { Textarea } from '@spareparts/ui/components/ui/textarea';
import { CalendarIcon } from 'lucide-react';

import { GovernanceActionDialog, type GovernanceActionOutcome } from '../governance';
import { describeAdminError } from '../../lib/errors/error-view';
import { formatDate } from '../../lib/format';
import { formatStatusLabel } from '../../lib/status';
import type { useMerchantUpdateSettingsMutation } from '../../lib/settings';

type SettingsShape = {
  name: string;
  description?: string | null;
  legalName?: string | null;
  businessForm?: string | null;
  tinNumber?: string | null;
  commercialRegistrationNumber?: string | null;
  businessLicenseNumber?: string | null;
  licenseRenewedUntil?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  addressLine?: string | null;
  city?: string | null;
  subcity?: string | null;
};

export type SettingsSectionKey = 'identity' | 'legal' | 'license' | 'contact';

export const BUSINESS_FORMS = [
  { value: 'sole_proprietor', label: 'Sole proprietor' },
  { value: 'partnership', label: 'Partnership' },
  { value: 'private_limited_company', label: 'Private limited company' },
  { value: 'share_company', label: 'Share company' },
  { value: 'cooperative', label: 'Cooperative' },
  { value: 'other', label: 'Other' },
] as const;

export const VERIFICATION_LABELS: Record<string, string> = {
  unverified: 'Unverified',
  pending_review: 'Pending review',
  verified: 'Verified',
  rejected: 'Rejected',
};

export function verificationVariant(status: string): 'success' | 'warning' | 'destructive' | 'neutral' {
  if (status === 'verified') return 'success';
  if (status === 'pending_review') return 'warning';
  if (status === 'rejected') return 'destructive';
  return 'neutral';
}

export function businessFormLabel(value: string): string {
  return BUSINESS_FORMS.find((form) => form.value === value)?.label ?? formatStatusLabel(value);
}

function fieldLabel(key: string): string {
  const labels: Record<string, string> = {
    name: 'Store name',
    description: 'Description',
    legalName: 'Legal business name',
    businessForm: 'Business form',
    tinNumber: 'TIN',
    commercialRegistrationNumber: 'Commercial registration number',
    businessLicenseNumber: 'License number',
    licenseRenewedUntil: 'License valid until',
    contactEmail: 'Contact email',
    contactPhone: 'Contact phone',
    addressLine: 'Address',
    city: 'City',
    subcity: 'Subcity or woreda',
  };
  return labels[key] ?? key;
}

function normalizedChanged(
  key: string,
  formValue: string,
  settings: Record<string, unknown>,
): boolean {
  const current = ((settings[key] as string | null) ?? '').trim();
  return formValue.trim() !== current;
}

function failureOutcome(error: unknown): GovernanceActionOutcome {
  const view = describeAdminError(error);
  return {
    status: 'error',
    title: 'Update failed',
    description: view.description,
    correlationId: view.correlationId,
  };
}

type FormState = Record<string, string>;

type UpdateMutation = ReturnType<typeof useMerchantUpdateSettingsMutation>;

/**
 * Provides the governed edit dialog for one settings section.
 *
 * @param settings - The verified settings record, when loaded.
 * @param mutation - The shared governed update mutation.
 * @param refetch - Invalidation callback after a successful write.
 * @returns `openDialog` to start editing a section and `editorDialog` to render.
 */
export function useSettingsEditor(
  settings: SettingsShape | undefined,
  mutation: UpdateMutation,
  refetch: () => void,
) {
  const [openSection, setOpenSection] = useState<SettingsSectionKey | null>(null);
  const [form, setForm] = useState<FormState>({});
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);

  const reasonValid = reason.trim().length >= 10;

  function setField(key: string, value: string) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function openDialog(section: SettingsSectionKey) {
    if (!settings) return;
    setForm({
      name: settings.name,
      description: settings.description ?? '',
      legalName: settings.legalName ?? '',
      businessForm: settings.businessForm ?? '',
      tinNumber: settings.tinNumber ?? '',
      commercialRegistrationNumber: settings.commercialRegistrationNumber ?? '',
      businessLicenseNumber: settings.businessLicenseNumber ?? '',
      licenseRenewedUntil: settings.licenseRenewedUntil ?? '',
      contactEmail: settings.contactEmail ?? '',
      contactPhone: settings.contactPhone ?? '',
      addressLine: settings.addressLine ?? '',
      city: settings.city ?? '',
      subcity: settings.subcity ?? '',
    });
    setReason('');
    setOutcome(null);
    setOpenSection(section);
  }

  const sectionFields: Record<SettingsSectionKey, string[]> = {
    identity: ['name', 'description'],
    legal: ['legalName', 'businessForm', 'tinNumber', 'commercialRegistrationNumber'],
    license: ['businessLicenseNumber', 'licenseRenewedUntil'],
    contact: ['contactEmail', 'contactPhone', 'addressLine', 'city', 'subcity'],
  };

  const currentFields = openSection ? sectionFields[openSection] : [];
  const changedKeys = settings
    ? currentFields.filter((key) =>
        normalizedChanged(key, form[key] ?? '', settings as unknown as Record<string, unknown>),
      )
    : [];
  const hasChanges = changedKeys.length > 0;
  const complianceChanged = changedKeys.some((key) =>
    [
      'legalName',
      'businessForm',
      'tinNumber',
      'commercialRegistrationNumber',
      'businessLicenseNumber',
      'licenseRenewedUntil',
    ].includes(key),
  );

  function confirmUpdate() {
    if (!openSection) return;
    const payload: Record<string, string | null | undefined> & { reason: string } = {
      reason: reason.trim(),
    };
    for (const key of changedKeys) {
      const raw = (form[key] ?? '').trim();
      if (key === 'name') {
        if (!raw) return;
        payload[key] = raw;
      } else {
        payload[key] = raw ? raw : null;
      }
    }
    mutation.mutate(payload, {
      onSuccess: (result) => {
        setOutcome({
          status: 'success',
          title: 'Settings updated',
          description: complianceChanged
            ? 'The change was recorded. Compliance edits reset licensing verification to unverified until platform review.'
            : 'The store profile update was recorded.',
          auditReference: result.auditReference,
          correlationId: result.correlationId,
        });
        refetch();
      },
      onError: (error) => setOutcome(failureOutcome(error)),
    });
  }

  function confirmGuarded() {
    if (!reasonValid || !hasChanges) return;
    confirmUpdate();
  }

  const sectionTitles: Record<SettingsSectionKey, string> = {
    identity: 'Edit store identity',
    legal: 'Edit legal identity',
    license: 'Edit business license',
    contact: 'Edit contact and location',
  };

  const editorDialog = (
    <GovernanceActionDialog
      actionLabel="Save changes"
      confirmDisabled={
        !reasonValid || !hasChanges || (openSection === 'identity' && !(form.name ?? '').trim())
      }
      description={
        complianceChanged
          ? 'Updates your merchant compliance profile. The change is recorded with your identity, reason, and before and after values. Compliance edits reset licensing verification to unverified until platform review.'
          : 'Updates your store profile. The change is recorded with your identity, reason, and before and after values.'
      }
      isSubmitting={mutation.isPending}
      onConfirm={confirmGuarded}
      onOpenChange={(open) => setOpenSection(open ? openSection : null)}
      open={openSection !== null}
      outcome={outcome}
      pendingLabel="Saving…"
      requiredPermission="act:settings"
      scopeItems={
        settings && openSection
          ? [
              { label: 'Store', value: settings.name },
              {
                label: 'Changed fields',
                value: changedKeys.length
                  ? changedKeys.map(fieldLabel).join(', ')
                  : 'No changes yet',
              },
            ]
          : []
      }
      title={openSection ? sectionTitles[openSection] : 'Edit settings'}
    >
      <div className="space-y-3">
        {openSection === 'identity' ? (
          <>
            <FieldRow label="Store name" htmlFor="settings-name">
              <Input
                id="settings-name"
                maxLength={200}
                onChange={(e) => setField('name', e.target.value)}
                value={form.name ?? ''}
              />
            </FieldRow>
            <FieldRow label="Description" htmlFor="settings-description">
              <Textarea
                id="settings-description"
                maxLength={2000}
                onChange={(e) => setField('description', e.target.value)}
                placeholder="Describe your store for customers."
                rows={4}
                value={form.description ?? ''}
              />
            </FieldRow>
          </>
        ) : null}
        {openSection === 'legal' ? (
          <>
            <FieldRow label="Legal business name" htmlFor="settings-legal-name">
              <Input
                id="settings-legal-name"
                maxLength={200}
                onChange={(e) => setField('legalName', e.target.value)}
                placeholder="Registered business name"
                value={form.legalName ?? ''}
              />
            </FieldRow>
            <Field>
              <FieldLabel htmlFor="settings-business-form">Business form</FieldLabel>
              <Select
                onValueChange={(value) => setField('businessForm', value)}
                value={form.businessForm ?? ''}
              >
                <SelectTrigger id="settings-business-form">
                  <SelectValue placeholder="Select your business form" />
                </SelectTrigger>
                <SelectContent>
                  {BUSINESS_FORMS.map((form_) => (
                    <SelectItem key={form_.value} value={form_.value}>
                      {form_.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <FieldRow label="TIN (10 digits)" htmlFor="settings-tin">
              <Input
                id="settings-tin"
                inputMode="numeric"
                maxLength={10}
                onChange={(e) => setField('tinNumber', e.target.value)}
                placeholder="Taxpayer identification number"
                value={form.tinNumber ?? ''}
              />
            </FieldRow>
            <FieldRow label="Commercial registration number" htmlFor="settings-crn">
              <Input
                id="settings-crn"
                maxLength={80}
                onChange={(e) => setField('commercialRegistrationNumber', e.target.value)}
                value={form.commercialRegistrationNumber ?? ''}
              />
            </FieldRow>
          </>
        ) : null}
        {openSection === 'license' ? (
          <>
            <FieldRow label="Business license number" htmlFor="settings-license-number">
              <Input
                id="settings-license-number"
                maxLength={80}
                onChange={(e) => setField('businessLicenseNumber', e.target.value)}
                value={form.businessLicenseNumber ?? ''}
              />
            </FieldRow>
            <Field>
              <FieldLabel id="settings-license-until-label">License valid until</FieldLabel>
              <LicenseDatePicker
                value={form.licenseRenewedUntil ?? ''}
                onChange={(date) => setField('licenseRenewedUntil', date)}
              />
              <FieldDescription>
                The renewal validity date on your current business license. Ethiopian licenses
                require periodic renewal.
              </FieldDescription>
            </Field>
          </>
        ) : null}
        {openSection === 'contact' ? (
          <>
            <FieldRow label="Contact email" htmlFor="settings-contact-email">
              <Input
                id="settings-contact-email"
                maxLength={320}
                onChange={(e) => setField('contactEmail', e.target.value)}
                type="email"
                value={form.contactEmail ?? ''}
              />
            </FieldRow>
            <FieldRow label="Contact phone" htmlFor="settings-contact-phone">
              <Input
                id="settings-contact-phone"
                maxLength={20}
                onChange={(e) => setField('contactPhone', e.target.value)}
                type="tel"
                value={form.contactPhone ?? ''}
              />
            </FieldRow>
            <FieldRow label="Address" htmlFor="settings-address">
              <Input
                id="settings-address"
                maxLength={300}
                onChange={(e) => setField('addressLine', e.target.value)}
                value={form.addressLine ?? ''}
              />
            </FieldRow>
            <FieldRow label="City" htmlFor="settings-city">
              <Input
                id="settings-city"
                maxLength={120}
                onChange={(e) => setField('city', e.target.value)}
                value={form.city ?? ''}
              />
            </FieldRow>
            <FieldRow label="Subcity or woreda" htmlFor="settings-subcity">
              <Input
                id="settings-subcity"
                maxLength={120}
                onChange={(e) => setField('subcity', e.target.value)}
                value={form.subcity ?? ''}
              />
            </FieldRow>
          </>
        ) : null}
        <Field>
          <FieldLabel htmlFor="settings-reason">Reason</FieldLabel>
          <Textarea
            id="settings-reason"
            maxLength={1000}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Explain why this change is being made (at least 10 characters)."
            rows={2}
            value={reason}
          />
        </Field>
      </div>
    </GovernanceActionDialog>
  );

  return { openDialog, editorDialog };
}

function LicenseDatePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (date: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = value ? new Date(`${value}T00:00:00`) : undefined;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-labelledby="settings-license-until-label"
          className="flex min-h-11 sm:min-h-9 w-full items-center justify-start gap-2 rounded-md border border-input bg-transparent px-3 text-left text-sm shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <CalendarIcon className="size-4 text-muted-foreground" aria-hidden="true" />
          {selected ? (
            <span>{formatDate(value)}</span>
          ) : (
            <span className="text-muted-foreground">Select the license validity date</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => {
            if (date) {
              const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
              onChange(iso);
            }
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function FieldRow({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
      {children}
    </Field>
  );
}
