/**
 * Product media management section (Domain G2).
 *
 * @remarks
 * - **Scope:** merchant-dashboard product detail media card.
 * - **Authority:** validated product detail media entries and mutation receipts.
 * - **Invariants:** uploads run the direct-to-storage pipeline; images require
 *   alt text; mutations end in audit receipts and are suppressed in degraded mode.
 */

import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ImagePlus, Loader2, Pencil, Trash2, Images } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../governance/governance-action-dialog';
import { MerchantButton, MerchantCard } from '../page';
import { ApiError } from '../../lib/api';
import {
  useMerchantMediaUploadMutation,
  useMerchantMediaUpdateMutation,
  useMerchantMediaDetachMutation,
  MERCHANT_MEDIA_LIMITS,
  type MerchantMediaUploadPhase,
  type MerchantProductMediaEntry,
} from '../../lib/catalog';

const phaseLabels: Record<MerchantMediaUploadPhase, string> = {
  preparing: 'Preparing upload…',
  uploading: 'Uploading file…',
  confirming: 'Verifying upload…',
  attaching: 'Attaching to product…',
};

type MediaAction =
  | { kind: 'upload' }
  | { kind: 'alt'; entry: MerchantProductMediaEntry }
  | { kind: 'remove'; entry: MerchantProductMediaEntry };

interface ProductMediaSectionProps {
  productId: string;
  media: MerchantProductMediaEntry[];
  canEdit: boolean;
  mutationsSuppressed: boolean;
}

function failureOutcome(error: unknown, noun: string): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    return {
      status: 'error',
      title: `${noun} failed`,
      description:
        error.status === 403
          ? 'Your account does not have the required catalog action permission.'
          : error.status === 422
            ? `${error.message}`
            : `The ${noun.toLowerCase()} could not be completed.`,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: `${noun} failed`,
    description: 'The request could not be completed.',
  };
}

/**
 * Renders the product media card with upload pipeline and ordering controls.
 */
export function ProductMediaSection({
  productId,
  media,
  canEdit,
  mutationsSuppressed,
}: ProductMediaSectionProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadMutation = useMerchantMediaUploadMutation(productId);
  const updateMutation = useMerchantMediaUpdateMutation(productId);
  const detachMutation = useMerchantMediaDetachMutation(productId);

  const [action, setAction] = useState<MediaAction | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [altInput, setAltInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [phase, setPhase] = useState<MerchantMediaUploadPhase | null>(null);
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [reorderReason, setReorderReason] = useState<string | null>(null);

  const editable = canEdit && !mutationsSuppressed;
  const sorted = [...media].sort((a, b) => a.position - b.position);
  const reasonValid = reasonInput.trim().length >= 10;
  const isImageUpload = pendingFile ? !pendingFile.type.startsWith('video/') : true;
  const altRequired = action?.kind === 'upload' && isImageUpload;
  const altValid = !altRequired || altInput.trim().length > 0;

  function resetDialog() {
    setAction(null);
    setPendingFile(null);
    setAltInput('');
    setReasonInput('');
    setPhase(null);
    setOutcome(null);
    uploadMutation.reset();
    updateMutation.reset();
    detachMutation.reset();
  }

  function closeDialog(open: boolean) {
    if (open) return;
    resetDialog();
  }

  function pickFile() {
    fileInputRef.current?.click();
  }

  function onFilePicked(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    const isImage = file.type.startsWith('image/');
    if (!isVideo && !isImage) return;
    const allowed = isVideo ? MERCHANT_MEDIA_LIMITS.videoTypes : MERCHANT_MEDIA_LIMITS.imageTypes;
    if (!(allowed as readonly string[]).includes(file.type)) return;
    const cap = isVideo ? MERCHANT_MEDIA_LIMITS.videoMaxBytes : MERCHANT_MEDIA_LIMITS.imageMaxBytes;
    if (file.size > cap) return;
    setPendingFile(file);
    setAltInput('');
    setReasonInput('');
    setOutcome(null);
    setAction({ kind: 'upload' });
  }

  function confirmUpload() {
    if (!pendingFile || !reasonValid || !altValid) return;
    setOutcome(null);
    uploadMutation.mutate(
      {
        file: pendingFile,
        altText: altInput.trim(),
        reason: reasonInput.trim(),
        onPhaseChange: setPhase,
      },
      {
        onSuccess: (result) =>
          setOutcome({
            status: 'success',
            title: 'Media added',
            description: 'The file was uploaded and attached to the product.',
            auditReference: result.auditReference,
            correlationId: result.correlationReference,
          }),
        onError: (error) => {
          setPhase(null);
          setOutcome(failureOutcome(error, 'Upload'));
        },
      },
    );
  }

  function confirmAltEdit() {
    if (action?.kind !== 'alt' || !altInput.trim() || !reasonValid) return;
    updateMutation.mutate(
      {
        productMediaId: action.entry.id,
        altText: altInput.trim(),
        reason: reasonInput.trim(),
      },
      {
        onSuccess: (result) =>
          setOutcome({
            status: 'success',
            title: 'Alt text updated',
            description: 'The media alt text was saved.',
            auditReference: result.auditReference,
            correlationId: result.correlationReference,
          }),
        onError: (error) => setOutcome(failureOutcome(error, 'Update')),
      },
    );
  }

  function confirmRemove() {
    if (action?.kind !== 'remove' || !reasonValid) return;
    detachMutation.mutate(
      { productMediaId: action.entry.id, reason: reasonInput.trim() },
      {
        onSuccess: (result) =>
          setOutcome({
            status: 'success',
            title: 'Media removed',
            description: 'The media was detached from the product.',
            auditReference: result.auditReference,
            correlationId: result.correlationReference,
          }),
        onError: (error) => setOutcome(failureOutcome(error, 'Removal')),
      },
    );
  }

  function move(entry: MerchantProductMediaEntry, direction: -1 | 1) {
    const index = sorted.findIndex((item) => item.id === entry.id);
    const neighbor = sorted[index + direction];
    if (!neighbor) return;
    const reason = window.prompt(
      `Reason for moving this ${entry.asset.kind} ${direction === -1 ? 'earlier' : 'later'} (min 10 characters):`,
    );
    if (!reason || reason.trim().length < 10) return;
    setReorderReason(null);
    updateMutation.mutate(
      {
        productMediaId: entry.id,
        position: neighbor.position,
        reason: reason.trim(),
      },
      {
        onError: (error) => setReorderReason(describeReorderError(error)),
      },
    );
  }

  function describeReorderError(error: unknown): string {
    if (error instanceof ApiError) return error.message;
    return 'The reorder could not be completed.';
  }

  const dialogOpen = action !== null;
  const dialogTitle =
    action?.kind === 'upload'
      ? 'Add media'
      : action?.kind === 'alt'
        ? 'Edit alt text'
        : 'Remove media';
  const isSubmitting =
    uploadMutation.isPending || updateMutation.isPending || detachMutation.isPending;

  return (
    <MerchantCard icon={<Images aria-hidden="true" />} title="Media">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,video/mp4"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={onFilePicked}
      />

      {sorted.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No media yet. Product photos and videos appear in the storefront in this order; the first
          image is the primary visual.
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {sorted.map((entry, index) => (
            <li key={entry.id} className="group relative">
              <div className="overflow-hidden rounded-lg border bg-muted/30">
                {entry.asset.kind === 'image' && entry.asset.url ? (
                  <img
                    src={entry.asset.url}
                    alt={entry.altText ?? entry.asset.altText ?? `Product image ${index + 1}`}
                    className="aspect-square w-full object-cover"
                  />
                ) : entry.asset.kind === 'video' && entry.asset.url ? (
                  <video
                    src={entry.asset.url}
                    className="aspect-square w-full object-cover"
                    controls
                    preload="metadata"
                  />
                ) : (
                  <div className="flex aspect-square items-center justify-center text-xs text-muted-foreground">
                    Unavailable
                  </div>
                )}
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-1">
                <div className="flex min-w-0 items-center gap-1">
                  {index === 0 ? (
                    <Badge variant="secondary" className="text-[10px]">
                      Primary
                    </Badge>
                  ) : null}
                  {entry.asset.kind === 'image' && !(entry.altText ?? entry.asset.altText) ? (
                    <Badge variant="warning" className="text-[10px]">
                      Alt text missing
                    </Badge>
                  ) : null}
                  <Badge variant="outline" className="text-[10px]">
                    {entry.asset.kind === 'image' ? 'Image' : 'Video'}
                  </Badge>
                </div>
                {editable ? (
                  <div className="flex items-center">
                    <MerchantButton
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Move earlier"
                      disabled={index === 0 || updateMutation.isPending}
                      onClick={() => move(entry, -1)}
                    >
                      <ArrowLeft aria-hidden="true" className="size-3.5" />
                    </MerchantButton>
                    <MerchantButton
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Move later"
                      disabled={index === sorted.length - 1 || updateMutation.isPending}
                      onClick={() => move(entry, 1)}
                    >
                      <ArrowRight aria-hidden="true" className="size-3.5" />
                    </MerchantButton>
                    <MerchantButton
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Edit alt text"
                      onClick={() => {
                        setAction({ kind: 'alt', entry });
                        setAltInput(entry.altText ?? entry.asset.altText ?? '');
                        setReasonInput('');
                        setOutcome(null);
                      }}
                    >
                      <Pencil aria-hidden="true" className="size-3.5" />
                    </MerchantButton>
                    <MerchantButton
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Remove media"
                      onClick={() => {
                        setAction({ kind: 'remove', entry });
                        setReasonInput('');
                        setOutcome(null);
                      }}
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
                    </MerchantButton>
                  </div>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {entry.altText ?? entry.asset.altText ?? 'No alt text'}
              </p>
            </li>
          ))}
        </ul>
      )}

      {reorderReason ? (
        <p className="mt-2 text-xs text-destructive" role="alert">
          {reorderReason}
        </p>
      ) : null}

      {editable ? (
        <div className="mt-4 flex flex-col gap-2 border-t pt-4 sm:flex-row sm:flex-wrap">
          <MerchantButton
            className="w-full sm:w-auto"
            type="button"
            variant="outline"
            onClick={pickFile}
          >
            <ImagePlus aria-hidden="true" /> Add media
          </MerchantButton>
          <p className="text-xs text-muted-foreground sm:ml-2 sm:self-center">
            JPEG, PNG, or WebP up to 10 MB. MP4 up to 100 MB.
          </p>
        </div>
      ) : null}

      {dialogOpen ? (
        <GovernanceActionDialog
          actionLabel={
            action.kind === 'upload'
              ? 'Upload media'
              : action.kind === 'alt'
                ? 'Save alt text'
                : 'Remove media'
          }
          confirmDisabled={!reasonValid || (action.kind !== 'remove' && !altValid)}
          description={
            action.kind === 'remove'
              ? 'The media is detached from this product. The file itself is retained.'
              : action.kind === 'upload'
                ? 'The file uploads directly to storage, then attaches to this product.'
                : 'Alt text describes the visual for accessibility and search.'
          }
          destructive={action.kind === 'remove'}
          isSubmitting={isSubmitting}
          onConfirm={
            action.kind === 'upload'
              ? confirmUpload
              : action.kind === 'alt'
                ? confirmAltEdit
                : confirmRemove
          }
          onOpenChange={closeDialog}
          open
          outcome={outcome}
          pendingLabel={phase ? phaseLabels[phase] : 'Working…'}
          requiredPermission="act:catalog"
          scopeItems={[
            ...(action.kind === 'upload' && pendingFile
              ? [
                  { label: 'File', value: pendingFile.name },
                  { label: 'Size', value: `${(pendingFile.size / (1024 * 1024)).toFixed(2)} MB` },
                ]
              : []),
            {
              label: 'Result',
              value:
                action.kind === 'remove'
                  ? 'Media detached from product'
                  : 'Media updated immediately',
            },
          ]}
          title={dialogTitle}
        >
          {action.kind !== 'remove' ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="media-alt-input">
                Alt text{altRequired ? '' : ' (optional for video)'}
              </FieldLabel>
              <Input
                className="min-h-11 sm:min-h-7"
                disabled={isSubmitting}
                id="media-alt-input"
                onChange={(event) => setAltInput(event.target.value)}
                placeholder="Front view of brake pad set"
                value={altInput}
              />
              {altRequired ? (
                <FieldDescription>
                  Required for images so the catalog stays accessible.
                </FieldDescription>
              ) : null}
            </Field>
          ) : null}
          <Field className="mt-4 grid gap-2">
            <FieldLabel className="text-xs font-medium" htmlFor="media-reason-input">
              Governance reason
            </FieldLabel>
            <Textarea
              aria-describedby="media-reason-help"
              className="min-h-24"
              disabled={isSubmitting}
              id="media-reason-input"
              onChange={(event) => setReasonInput(event.target.value)}
              placeholder="Enter a reason"
              value={reasonInput}
            />
            <FieldDescription id="media-reason-help">
              At least 10 characters. Saved in the audit trail.
            </FieldDescription>
          </Field>
          {isSubmitting && phase ? (
            <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground" role="status">
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              {phaseLabels[phase]}
            </p>
          ) : null}
        </GovernanceActionDialog>
      ) : null}
    </MerchantCard>
  );
}
