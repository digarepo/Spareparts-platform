import { useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { TENANT_LOGO_TYPES, TENANT_LOGO_MAX_BYTES } from '@spareparts/contracts/tenant';

import { useMerchantLogoUploadMutation, useMerchantLogoRemoveMutation } from '../../lib/settings';
import { MerchantButton } from './merchant-button';

function formatBytes(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

function initialsFor(storeName: string): string {
  return (
    storeName
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word.charAt(0))
      .join('')
      .toUpperCase() || 'S'
  );
}

/**
 * Circular store logo preview identical to the sidebar and mobile identity
 * treatment: the active logo image or the initials fallback.
 */
export function MerchantLogoPreview({
  logoUrl,
  storeName,
  className = 'size-20 sm:size-24',
}: {
  logoUrl: string | null;
  storeName: string;
  className?: string;
}) {
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={storeName ? `${storeName} logo` : 'Store logo'}
        className={`${className} rounded-full border border-border bg-background object-cover`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`flex ${className} items-center justify-center rounded-full border border-border bg-primary text-xl font-semibold tracking-wide text-primary-foreground`}
    >
      {initialsFor(storeName)}
    </span>
  );
}

/**
 * Store identity composition: prominent circular logo preview, the identity
 * fields beside it, then logo management controls.
 *
 * @remarks
 * Upload, replacement, and removal share one governed surface. Every action
 * requires a reason because branding changes are audited tenant settings
 * mutations. The preview leads; replacement controls are secondary actions;
 * removal is visually separated as destructive. Guidance appears in the
 * upload form when it is needed rather than as permanent instruction text.
 */
export function MerchantLogoSection({
  logoUrl,
  storeName,
  canAct,
  children,
}: {
  logoUrl: string | null;
  storeName: string;
  canAct: boolean;
  /** Identity fields rendered beside the preview, typically a compact dl. */
  children?: ReactNode;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'upload' | 'remove' | null>(null);
  const uploadMutation = useMerchantLogoUploadMutation();
  const removeMutation = useMerchantLogoRemoveMutation();
  const busy = uploadMutation.isPending || removeMutation.isPending;

  const accept = TENANT_LOGO_TYPES.join(',');
  const reasonValid = reason.trim().length >= 3;

  function resetFlow() {
    setPendingFile(null);
    setReason('');
    setMode(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function validateFile(file: File): string | null {
    if (!(TENANT_LOGO_TYPES as readonly string[]).includes(file.type)) {
      return 'Logos must be JPEG, PNG, or WebP images.';
    }
    if (file.size > TENANT_LOGO_MAX_BYTES) {
      return `Logos must be ${formatBytes(TENANT_LOGO_MAX_BYTES)} or smaller. This file is ${formatBytes(file.size)}.`;
    }
    if (file.size === 0) {
      return 'The selected file is empty.';
    }
    return null;
  }

  async function confirmUpload() {
    if (!pendingFile || !reasonValid) return;
    try {
      const result = await uploadMutation.mutateAsync({ file: pendingFile, reason: reason.trim() });
      toast.success('Logo updated', {
        description: `Your storefront brand mark is active. Reference ${result.correlationReference}.`,
      });
      resetFlow();
    } catch (error) {
      toast.error('Logo upload failed', {
        description: error instanceof Error ? error.message : 'The logo could not be activated.',
      });
    }
  }

  async function confirmRemove() {
    if (!reasonValid) return;
    try {
      await removeMutation.mutateAsync({ reason: reason.trim() });
      toast.success('Logo removed', {
        description: 'Your store initials are shown until a new logo is uploaded.',
      });
      resetFlow();
    } catch (error) {
      toast.error('Logo removal failed', {
        description: error instanceof Error ? error.message : 'The logo could not be removed.',
      });
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-5">
        <MerchantLogoPreview logoUrl={logoUrl} storeName={storeName} />
        <div className="min-w-0 flex-1 space-y-4">
          {children}
          {canAct && !mode ? (
            <div>
              <MerchantButton
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setMode('upload');
                  setReason('');
                }}
              >
                {logoUrl ? 'Replace logo' : 'Upload logo'}
              </MerchantButton>
              {!logoUrl ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  No logo is set. Your store initials stand in until you upload one.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {mode === 'upload' ? (
        <form
          className="grid max-w-lg gap-4 rounded-lg border border-border bg-card p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void confirmUpload();
          }}
        >
          <Field>
            <FieldLabel htmlFor="logo-file">
              {logoUrl ? 'Replacement image' : 'Logo image'}
            </FieldLabel>
            <Input
              id="logo-file"
              ref={fileInputRef}
              type="file"
              accept={accept}
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                if (!file) {
                  setPendingFile(null);
                  return;
                }
                const problem = validateFile(file);
                if (problem) {
                  toast.error('Unsupported logo file', { description: problem });
                  event.target.value = '';
                  setPendingFile(null);
                  return;
                }
                setPendingFile(file);
              }}
            />
            <FieldDescription>
              JPEG, PNG, or WebP up to {formatBytes(TENANT_LOGO_MAX_BYTES)}. A square image at
              least 128 pixels wide works best. The preview above is what your workspace shows.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="logo-reason">Reason for this change</FieldLabel>
            <Input
              id="logo-reason"
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
              placeholder="For example: updated brand asset from our designer"
            />
            <FieldDescription>
              Recorded in your store audit history with this change.
            </FieldDescription>
          </Field>
          <div className="flex flex-wrap gap-2">
            <MerchantButton type="submit" disabled={busy || !pendingFile || !reasonValid}>
              {uploadMutation.isPending
                ? 'Uploading'
                : logoUrl
                  ? 'Confirm replacement'
                  : 'Confirm upload'}
            </MerchantButton>
            <MerchantButton type="button" variant="outline" disabled={busy} onClick={resetFlow}>
              Cancel
            </MerchantButton>
          </div>
        </form>
      ) : null}

      {logoUrl && canAct && !mode ? (
        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            Removing the logo shows your store initials instead.
          </p>
          <MerchantButton
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setMode('remove');
              setReason('');
            }}
          >
            Remove logo
          </MerchantButton>
        </div>
      ) : null}

      {mode === 'remove' ? (
        <form
          className="grid max-w-lg gap-4 rounded-lg border border-destructive/40 bg-destructive/5 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void confirmRemove();
          }}
        >
          <Field>
            <FieldLabel htmlFor="logo-remove-reason">Reason for removal</FieldLabel>
            <Input
              id="logo-remove-reason"
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
              placeholder="For example: retiring the old brand mark"
            />
            <FieldDescription>
              Your store initials replace the logo in the workspace. Recorded in your store audit
              history.
            </FieldDescription>
          </Field>
          <div className="flex flex-wrap gap-2">
            <MerchantButton type="submit" variant="destructive" disabled={busy || !reasonValid}>
              {removeMutation.isPending ? 'Removing' : 'Confirm removal'}
            </MerchantButton>
            <MerchantButton type="button" variant="outline" disabled={busy} onClick={resetFlow}>
              Cancel
            </MerchantButton>
          </div>
        </form>
      ) : null}
    </div>
  );
}
