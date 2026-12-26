/** Tenant settings route: Ethiopian merchant compliance profile governance. */

import { useCallback, useRef, useState } from 'react';
import type { Route } from './+types/settings';

import { useQueryClient } from '@tanstack/react-query';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Calendar } from '@spareparts/ui/components/ui/calendar';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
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
import { CalendarIcon, RotateCcw, X } from 'lucide-react';

import { UploadDropzone } from '@spareparts/ui/components/ui/upload-dropzone';
import { useUploadQueue } from '@spareparts/ui/hooks/use-upload-queue';
import type { UploadQueueItem, UploadPipelineCallbacks } from '@spareparts/ui/lib/upload-queue';

import { GovernanceActionDialog, type GovernanceActionOutcome } from '../components/governance';
import { MerchantButton } from '../components/page/merchant-button';
import { MerchantLogoSection } from '../components/page/merchant-logo-section';
import {
  DetailItem,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import { can } from '../lib/auth';
import { useMerchantAuth } from '../lib/auth';
import { describeAdminError } from '../lib/errors/error-view';
import { ApiError } from '../lib/api/errors';
import { formatDate, formatDateTime } from '../lib/format';
import { getMerchantRouteMeta } from '../lib/navigation';
import {
  merchantSettingsQueryOptions,
  useMerchantComplianceDeleteMutation,
  useMerchantComplianceDocumentsQuery,
  useMerchantComplianceResumeMutation,
  useMerchantComplianceUploadMutation,
  runMerchantComplianceUploadPipeline,
  useMerchantSettingsQuery,
  useMerchantUpdateSettingsMutation,
} from '../lib/settings';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';
import { merchantQueryKeys } from '../lib/query/keys';
import { formatStatusLabel, statusVariant } from '../lib/status';

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('settings');
}

export const clientLoader = createMerchantPrefetchLoader(() => ({
  warmup: [merchantSettingsQueryOptions()],
}));

const BUSINESS_FORMS = [
  { value: 'sole_proprietor', label: 'Sole proprietor' },
  { value: 'partnership', label: 'Partnership' },
  { value: 'private_limited_company', label: 'Private limited company' },
  { value: 'share_company', label: 'Share company' },
  { value: 'cooperative', label: 'Cooperative' },
  { value: 'other', label: 'Other' },
] as const;

const VERIFICATION_LABELS: Record<string, string> = {
  unverified: 'Unverified',
  pending_review: 'Pending review',
  verified: 'Verified',
  rejected: 'Rejected',
};

type SectionKey = 'identity' | 'legal' | 'license' | 'contact';

type FormState = Record<string, string>;

function failureOutcome(error: unknown): GovernanceActionOutcome {
  const view = describeAdminError(error);
  return {
    status: 'error',
    title: 'Update failed',
    description: view.description,
    correlationId: view.correlationId,
  };
}

export default function SettingsRoute() {
  const { state } = useMerchantAuth();
  const query = useMerchantSettingsQuery();
  const mutation = useMerchantUpdateSettingsMutation();
  const documentsQuery = useMerchantComplianceDocumentsQuery();
  const uploadMutation = useMerchantComplianceUploadMutation();
  const resumeMutation = useMerchantComplianceResumeMutation();
  const deleteMutation = useMerchantComplianceDeleteMutation();

  const queryClient = useQueryClient();
  const executeComplianceUpload = useCallback(
    async (item: UploadQueueItem<File>, callbacks: UploadPipelineCallbacks) => {
      await runMerchantComplianceUploadPipeline({ item, callbacks });
      void queryClient.invalidateQueries({
        queryKey: [...merchantQueryKeys.settings(), 'compliance-documents'],
      });
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.dashboard() });
    },
    [queryClient],
  );
  const uploadQueue = useUploadQueue<File>(executeComplianceUpload, { concurrency: 2 });

  async function viewDocument(documentId: string) {
    const { getStoredAccessToken } = await import('../lib/auth/session-storage');
    const { API_BASE_URL } = await import('../lib/api/config');
    const token = getStoredAccessToken();
    const response = await fetch(
      `${API_BASE_URL}/tenant/settings/documents/${encodeURIComponent(documentId)}/content`,
      { headers: token ? { authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) {
      setUploadError('The document could not be opened for viewing.');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  const [documentType, setDocumentType] = useState<
    'business_license' | 'commercial_registration' | 'tin_certificate'
  >('business_license');
  // Files awaiting batch confirmation. Each entry carries its own document
  // classification so one batch can mix licenses, registrations and
  // certificates; the section-level selector seeds the per-file default.
  const [pendingBatch, setPendingBatch] = useState<Array<{
    key: string;
    file: File;
    documentType: 'business_license' | 'commercial_registration' | 'tin_certificate';
  }> | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<{
    id: string;
    documentType: 'business_license' | 'commercial_registration' | 'tin_certificate';
  } | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [resumeTarget, setResumeTarget] = useState<string | null>(null);
  const resumeInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [openSection, setOpenSection] = useState<SectionKey | null>(null);
  const [form, setForm] = useState<FormState>({});
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);

  const settings = query.data;
  const canAct = state.status === 'authenticated' && can(state.user.permissions, 'act', 'settings');

  function describeUploadFailure(error: unknown): string {
    // Transfer failures carry an operations correlation reference in their
    // own message; api errors render through the safe error vocabulary.
    if (error instanceof Error && !(error instanceof ApiError) && error.message) {
      return error.message;
    }
    return describeAdminError(error).description;
  }
  const reasonValid = reason.trim().length >= 10;

  function openDialog(section: SectionKey) {
    if (!settings) return;
    const base: FormState = {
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
    };
    setForm(base);
    setReason('');
    setOutcome(null);
    setOpenSection(section);
  }

  const sectionFields: Record<SectionKey, string[]> = {
    identity: ['name', 'description'],
    legal: ['legalName', 'businessForm', 'tinNumber', 'commercialRegistrationNumber'],
    license: ['businessLicenseNumber', 'licenseRenewedUntil'],
    contact: ['contactEmail', 'contactPhone', 'addressLine', 'city', 'subcity'],
  };

  const currentFields = openSection ? sectionFields[openSection] : [];
  const changedKeys = settings
    ? currentFields.filter((key) => normalizedChanged(key, form[key] ?? '', settings))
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
        void query.refetch();
      },
      onError: (error) => setOutcome(failureOutcome(error)),
    });
  }

  const sectionTitles: Record<SectionKey, string> = {
    identity: 'Edit store identity',
    legal: 'Edit legal identity',
    license: 'Edit business license',
    contact: 'Edit contact and location',
  };

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Settings"
        description="Store profile and Ethiopian merchant compliance data owned by your business. Customers can review this profile when buying. Platform-governed verification state is not editable here."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      {query.isPending && !settings ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading settings.
        </div>
      ) : null}
      {query.isError && !settings ? (
        <div className="rounded-xl border bg-card p-6" role="alert">
          <p className="text-sm font-medium">Settings are unavailable</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Unverified information is not shown. Check your connection and try again.
          </p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-4 min-h-11 rounded-lg border border-border px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
          >
            Try again
          </button>
        </div>
      ) : null}
      {settings ? (
        <>
          <MerchantSection
            title="Store identity"
            description="The customer-facing store presentation shown on your public merchant profile."
            actions={
              canAct ? (
                <MerchantButton variant="outline" onClick={() => openDialog('identity')}>
                  Edit
                </MerchantButton>
              ) : undefined
            }
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailItem label="Store name" value={settings.name} />
              <DetailItem label="Description" value={settings.description ?? 'Not set'} />
            </dl>
          </MerchantSection>

          <MerchantLogoSection
            logoUrl={settings.logoUrl}
            storeName={settings.name}
            canAct={canAct}
          />

          <MerchantSection
            title="Legal identity"
            description="Registered business identity for Ethiopian merchant compliance. Editing these fields resets licensing verification until platform review."
            actions={
              canAct ? (
                <MerchantButton variant="outline" onClick={() => openDialog('legal')}>
                  Edit
                </MerchantButton>
              ) : undefined
            }
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailItem label="Legal business name" value={settings.legalName ?? 'Not set'} />
              <DetailItem
                label="Business form"
                value={settings.businessForm ? businessFormLabel(settings.businessForm) : 'Not set'}
              />
              <DetailItem label="TIN" value={settings.tinNumber ?? 'Not set'} />
              <DetailItem
                label="Commercial registration number"
                value={settings.commercialRegistrationNumber ?? 'Not set'}
              />
            </dl>
          </MerchantSection>

          <MerchantSection
            title="Business license"
            description="License details and platform verification state. Verification is performed by the platform against your declared license data."
            actions={
              canAct ? (
                <MerchantButton variant="outline" onClick={() => openDialog('license')}>
                  Edit
                </MerchantButton>
              ) : undefined
            }
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailItem
                label="License number"
                value={settings.businessLicenseNumber ?? 'Not set'}
              />
              <DetailItem
                label="License valid until"
                value={
                  settings.licenseRenewedUntil
                    ? formatDate(settings.licenseRenewedUntil)
                    : 'Not set'
                }
              />
              <DetailItem
                label="Verification status"
                value={
                  <Badge variant={verificationVariant(settings.verificationStatus)}>
                    {VERIFICATION_LABELS[settings.verificationStatus] ??
                      formatStatusLabel(settings.verificationStatus)}
                  </Badge>
                }
              />
            </dl>
            {settings.verificationStatus !== 'verified' ? (
              <FieldDescription className="mt-3">
                Complete your legal identity and license details accurately. Platform verification
                confirms your business is licensed in Ethiopia before customers see a verified
                badge.
              </FieldDescription>
            ) : null}
          </MerchantSection>

          <MerchantSection
            title="License documents"
            description="Scanned licensing evidence uploaded for platform verification review. Documents are private and never shown to customers."
          >
            {canAct ? (
              <div className="mb-4 rounded-lg border bg-muted/30 p-3">
                <FieldGroup className="flex flex-col gap-3">
                  <Field className="sm:max-w-xs">
                    <FieldLabel htmlFor="document-type">Default document type</FieldLabel>
                    <Select
                      value={documentType}
                      onValueChange={(value) => setDocumentType(value as typeof documentType)}
                    >
                      <SelectTrigger id="document-type" className="min-h-11 sm:min-h-7">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="business_license">Business license</SelectItem>
                        <SelectItem value="commercial_registration">
                          Commercial registration
                        </SelectItem>
                        <SelectItem value="tin_certificate">TIN certificate</SelectItem>
                      </SelectContent>
                    </Select>
                    <FieldDescription>
                      New files start with this type; you can adjust each file before uploading.
                    </FieldDescription>
                  </Field>
                  <UploadDropzone
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    multiple
                    onFiles={(files) => {
                      setUploadError(null);
                      const accepted: File[] = [];
                      const rejected: string[] = [];
                      for (const file of files) {
                        if (
                          ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(
                            file.type,
                          )
                        ) {
                          accepted.push(file);
                        } else {
                          rejected.push(`${file.name} is not a PDF or image file.`);
                        }
                      }
                      if (rejected.length > 0) {
                        setUploadError(rejected.join(' '));
                      }
                      if (accepted.length > 0) {
                        setPendingBatch((current) => [
                          ...(current ?? []),
                          ...accepted.map((file, index) => ({
                            key: `${file.name}-${file.size}-${Date.now()}-${index}`,
                            file,
                            documentType,
                          })),
                        ]);
                      }
                    }}
                    label="Drop documents here, or browse"
                    hint="PDF, JPEG, PNG, or WebP. You can upload several documents at once."
                  />
                </FieldGroup>
                {pendingBatch && pendingBatch.length > 0 ? (
                  <div
                    className="mt-3 rounded-md border bg-background p-3"
                    aria-label="Documents ready to upload"
                  >
                    <p className="text-xs font-medium">
                      {pendingBatch.length} {pendingBatch.length === 1 ? 'document' : 'documents'}{' '}
                      ready to upload
                    </p>
                    <ul className="mt-2 space-y-2">
                      {pendingBatch.map((entry) => (
                        <li
                          key={entry.key}
                          className="flex flex-wrap items-center gap-2 rounded-md border p-2"
                        >
                          <span className="min-w-0 flex-1 truncate text-xs font-medium">
                            {entry.file.name}
                          </span>
                          <Select
                            value={entry.documentType}
                            onValueChange={(value) =>
                              setPendingBatch((current) =>
                                current
                                  ? current.map((candidate) =>
                                      candidate.key === entry.key
                                        ? {
                                            ...candidate,
                                            documentType: value as typeof entry.documentType,
                                          }
                                        : candidate,
                                    )
                                  : current,
                              )
                            }
                          >
                            <SelectTrigger
                              className="min-h-11 w-full sm:min-h-7 sm:w-56"
                              aria-label={`Document type for ${entry.file.name}`}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="business_license">Business license</SelectItem>
                              <SelectItem value="commercial_registration">
                                Commercial registration
                              </SelectItem>
                              <SelectItem value="tin_certificate">TIN certificate</SelectItem>
                            </SelectContent>
                          </Select>
                          <MerchantButton
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Remove ${entry.file.name} from batch`}
                            onClick={() =>
                              setPendingBatch((current) =>
                                current ? current.filter((c) => c.key !== entry.key) : current,
                              )
                            }
                          >
                            <X aria-hidden="true" className="size-3" />
                          </MerchantButton>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <MerchantButton
                        type="button"
                        onClick={() => {
                          const batch = pendingBatch;
                          setPendingBatch(null);
                          uploadQueue.enqueue(
                            batch.map((entry) => entry.file),
                            (file) => {
                              const entry = batch.find((candidate) => candidate.file === file);
                              return { documentType: entry?.documentType ?? documentType };
                            },
                          );
                        }}
                      >
                        Upload {pendingBatch.length}{' '}
                        {pendingBatch.length === 1 ? 'document' : 'documents'}
                      </MerchantButton>
                      <MerchantButton
                        type="button"
                        variant="ghost"
                        onClick={() => setPendingBatch(null)}
                      >
                        Discard batch
                      </MerchantButton>
                    </div>
                  </div>
                ) : null}
                {uploadQueue.items.filter((item) => item.phase !== 'cancelled').length > 0 ? (
                  <ul className="mt-3 space-y-2" aria-label="Document upload queue">
                    {uploadQueue.items
                      .filter((item) => item.phase !== 'cancelled')
                      .map((item) => (
                        <li key={item.id} className="text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate font-medium">{item.fileName}</span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              {item.phase === 'uploading' ? (
                                <span className="text-muted-foreground">
                                  {Math.round(item.progress * 100)}%
                                </span>
                              ) : (
                                <span
                                  className={
                                    item.phase === 'failed'
                                      ? 'text-destructive'
                                      : item.phase === 'completed'
                                        ? 'text-green-700 dark:text-green-400'
                                        : 'text-muted-foreground'
                                  }
                                >
                                  {item.phase === 'queued'
                                    ? 'Waiting'
                                    : item.phase === 'preparing'
                                      ? 'Preparing'
                                      : item.phase === 'confirming' || item.phase === 'finalizing'
                                        ? 'Verifying'
                                        : item.phase === 'completed'
                                          ? 'Uploaded'
                                          : item.phase === 'failed'
                                            ? 'Failed'
                                            : 'Cancelled'}
                                </span>
                              )}
                              {item.phase === 'failed' ? (
                                <>
                                  <MerchantButton
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`Retry ${item.fileName}`}
                                    onClick={() => uploadQueue.retry(item.id)}
                                  >
                                    <RotateCcw aria-hidden="true" className="size-3" />
                                  </MerchantButton>
                                  <MerchantButton
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`Dismiss ${item.fileName}`}
                                    onClick={() => uploadQueue.remove(item.id)}
                                  >
                                    <X aria-hidden="true" className="size-3" />
                                  </MerchantButton>
                                </>
                              ) : null}
                              {item.phase === 'queued' ||
                              item.phase === 'preparing' ||
                              item.phase === 'uploading' ? (
                                <MerchantButton
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={`Cancel ${item.fileName}`}
                                  onClick={() => uploadQueue.cancel(item.id)}
                                >
                                  <X aria-hidden="true" className="size-3" />
                                </MerchantButton>
                              ) : null}
                            </span>
                          </div>
                          {item.phase === 'uploading' ? (
                            <div
                              className="mt-1 h-1 overflow-hidden rounded-full bg-muted"
                              role="progressbar"
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={Math.round(item.progress * 100)}
                              aria-label={`Upload progress for ${item.fileName}`}
                            >
                              <div
                                className="h-full bg-primary transition-[width]"
                                style={{ width: `${Math.round(item.progress * 100)}%` }}
                              />
                            </div>
                          ) : null}
                          {item.phase === 'failed' ? (
                            <p className="mt-0.5 text-destructive" role="alert">
                              {item.error}
                            </p>
                          ) : null}
                        </li>
                      ))}
                  </ul>
                ) : null}
                {uploadQueue.items.some((item) => item.phase === 'completed') ? (
                  <button
                    type="button"
                    className="mt-2 text-xs text-muted-foreground underline-offset-2 hover:underline"
                    onClick={() => uploadQueue.clearFinished()}
                  >
                    Clear finished uploads
                  </button>
                ) : null}
              </div>
            ) : null}
            {uploadError ? (
              <FieldError className="mb-3 text-xs text-destructive">{uploadError}</FieldError>
            ) : null}
            {documentsQuery.data?.documents.length ? (
              <ul className="space-y-2" aria-label="Compliance documents">
                {documentsQuery.data.documents.map((document) => (
                  <li
                    key={document.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{document.fileName}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatStatusLabel(document.documentType)} ·{' '}
                        {formatDate(document.createdAt)}
                      </p>
                      {document.status === 'pending_upload' ? (
                        <p className="mt-1 text-xs text-warning">
                          Incomplete upload. The file transfer did not finish, so this record is not
                          submitted evidence. Use finish upload with the same file to complete it,
                          or remove it.
                        </p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={
                          document.status === 'active'
                            ? 'success'
                            : document.status === 'superseded'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {document.status === 'pending_upload'
                          ? 'Incomplete upload'
                          : formatStatusLabel(document.status)}
                      </Badge>
                      {document.status === 'active' ? (
                        <MerchantButton
                          className="px-2"
                          onClick={() => void viewDocument(document.id)}
                          size="sm"
                          type="button"
                          variant="link"
                        >
                          View
                        </MerchantButton>
                      ) : null}
                      {document.status === 'pending_upload' && canAct ? (
                        <MerchantButton
                          disabled={resumeMutation.isPending || uploadMutation.isPending}
                          onClick={() => {
                            setResumeTarget(document.id);
                            resumeInputRef.current?.click();
                          }}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          {resumeMutation.isPending && resumeTarget === document.id
                            ? 'Finishing…'
                            : 'Finish upload'}
                        </MerchantButton>
                      ) : null}
                      {document.status === 'active' && canAct ? (
                        <MerchantButton
                          disabled={uploadMutation.isPending}
                          onClick={() => {
                            setReplaceTarget({
                              id: document.id,
                              documentType: document.documentType,
                            });
                            replaceInputRef.current?.click();
                          }}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Replace
                        </MerchantButton>
                      ) : null}
                      {canAct && document.status !== 'superseded' ? (
                        <MerchantButton
                          disabled={deleteMutation.isPending}
                          onClick={() => deleteMutation.mutate(document.id)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          {deleteMutation.isPending ? 'Removing…' : 'Remove'}
                        </MerchantButton>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">
                No license documents uploaded yet. Platform reviewers use these documents when
                verifying your licensing profile.
              </p>
            )}
            <input
              accept="application/pdf,image/jpeg,image/png,image/webp"
              aria-hidden="true"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file || !replaceTarget) return;
                setUploadError(null);
                setUploadProgress(0);
                uploadMutation.mutate(
                  {
                    documentType: replaceTarget.documentType,
                    file,
                    replacesDocumentId: replaceTarget.id,
                    onProgress: (fraction) => setUploadProgress(fraction),
                  },
                  {
                    onError: (error) => setUploadError(describeUploadFailure(error)),
                    onSettled: () => {
                      setReplaceTarget(null);
                      setUploadProgress(null);
                    },
                  },
                );
              }}
              ref={replaceInputRef}
              tabIndex={-1}
              type="file"
            />
            <input
              accept="application/pdf,image/jpeg,image/png,image/webp"
              aria-hidden="true"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file || !resumeTarget) return;
                setUploadError(null);
                setUploadProgress(0);
                resumeMutation.mutate(
                  {
                    documentId: resumeTarget,
                    file,
                    onProgress: (fraction) => setUploadProgress(fraction),
                  },
                  {
                    onError: (error) => setUploadError(describeUploadFailure(error)),
                    onSettled: () => {
                      setResumeTarget(null);
                      setUploadProgress(null);
                    },
                  },
                );
              }}
              ref={resumeInputRef}
              tabIndex={-1}
              type="file"
            />
          </MerchantSection>

          <MerchantSection
            title="Contact and location"
            description="Public business contact details customers use to reach you."
            actions={
              canAct ? (
                <MerchantButton variant="outline" onClick={() => openDialog('contact')}>
                  Edit
                </MerchantButton>
              ) : undefined
            }
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailItem label="Contact email" value={settings.contactEmail ?? 'Not set'} />
              <DetailItem label="Contact phone" value={settings.contactPhone ?? 'Not set'} />
              <DetailItem label="Address" value={settings.addressLine ?? 'Not set'} />
              <DetailItem label="City" value={settings.city ?? 'Not set'} />
              <DetailItem label="Subcity or woreda" value={settings.subcity ?? 'Not set'} />
              <DetailItem label="Last updated" value={formatDateTime(settings.updatedAt)} />
            </dl>
          </MerchantSection>
        </>
      ) : null}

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
    </MerchantPage>
  );

  function setField(key: string, value: string) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function confirmGuarded() {
    if (!reasonValid || !hasChanges) return;
    confirmUpdate();
  }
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

function normalizedChanged(
  key: string,
  formValue: string,
  settings: Record<string, unknown>,
): boolean {
  const current = ((settings[key] as string | null) ?? '').trim();
  return formValue.trim() !== current;
}

function businessFormLabel(value: string): string {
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

function verificationVariant(status: string): 'success' | 'warning' | 'destructive' | 'neutral' {
  if (status === 'verified') return 'success';
  if (status === 'pending_review') return 'warning';
  if (status === 'rejected') return 'destructive';
  return 'neutral';
}
