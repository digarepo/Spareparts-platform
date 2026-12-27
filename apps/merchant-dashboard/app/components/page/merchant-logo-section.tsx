import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { TENANT_LOGO_TYPES, TENANT_LOGO_MAX_BYTES } from '@spareparts/contracts/tenant';

import { useMerchantLogoUploadMutation, useMerchantLogoRemoveMutation } from '../../lib/settings';
import { MerchantButton } from './merchant-button';
import { MerchantSection } from './merchant-section';

function formatBytes(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

/**
 * Merchant brand logo management section.
 *
 * @remarks
 * Upload, replacement, and removal share one governed surface. Every action
 * requires a reason because branding changes are audited tenant settings
 * mutations. The preview renders exactly what the sidebar renders: the
 * active logo or the initials fallback.
 */
export function MerchantLogoSection({
  logoUrl,
  storeName,
  canAct,
}: {
  logoUrl: string | null;
  storeName: string;
  canAct: boolean;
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
    <MerchantSection
      title="Brand logo"
      description="Your logo appears beside your store name in the merchant workspace. When no logo is set, your store initials are shown instead."
      actions={
        canAct && !mode ? (
          <div className="flex flex-wrap gap-2">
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
            {logoUrl ? (
              <MerchantButton
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setMode('remove');
                  setReason('');
                }}
              >
                Remove logo
              </MerchantButton>
            ) : null}
          </div>
        ) : undefined
      }
    >
      <div className="flex items-center gap-4">
        {logoUrl ? (
          <img
            src={logoUrl}
            alt={storeName ? `${storeName} logo` : 'Store logo'}
            className="size-16 rounded-full border border-border bg-background object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-16 items-center justify-center rounded-full border border-border bg-primary text-lg font-semibold tracking-wide text-primary-foreground"
          >
            {storeName
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((word) => word.charAt(0))
              .join('')
              .toUpperCase() || 'S'}
          </span>
        )}
        <p className="text-xs text-muted-foreground">
          {logoUrl
            ? 'This logo represents your store in the merchant workspace.'
            : 'No logo is set. JPEG, PNG, or WebP up to 2 MB. A square image at least 128 pixels wide works best.'}
        </p>
      </div>

      {mode === 'upload' ? (
        <form
          className="grid gap-4 rounded-lg border border-border bg-card p-4"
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
              JPEG, PNG, or WebP up to {formatBytes(TENANT_LOGO_MAX_BYTES)}.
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

      {mode === 'remove' ? (
        <form
          className="grid gap-4 rounded-lg border border-border bg-card p-4"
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
    </MerchantSection>
  );
}
