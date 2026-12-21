/**
 * Product media management section (Domain G2).
 *
 * @remarks
 * - **Scope:** merchant-dashboard product detail media card.
 * - **Authority:** validated product detail media entries and mutation receipts.
 * - **Invariants:** uploads run the direct-to-storage pipeline; images require
 *   alt text; mutations end in audit receipts and are suppressed in degraded mode.
 *   Multi-file batches share one governance reason but every file carries its
 *   own alt text, progress, failure and retry state through the upload queue.
 */

import { useCallback, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ImagePlus,
  Loader2,
  Pencil,
  RotateCcw,
  Trash2,
  Images,
  X,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { Textarea } from '@spareparts/ui/components/ui/textarea';
import { UploadDropzone } from '@spareparts/ui/components/ui/upload-dropzone';
import { useUploadQueue } from '@spareparts/ui/hooks/use-upload-queue';
import type { UploadQueueItem, UploadQueuePhase } from '@spareparts/ui/lib/upload-queue';

import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../governance/governance-action-dialog';
import { MerchantButton, MerchantCard } from '../page';
import { ApiError } from '../../lib/api';
import { merchantQueryKeys } from '../../lib/query/keys';
import {
  TENANT_MEDIA_MAX_IMAGES_PER_PRODUCT,
  TENANT_MEDIA_MAX_VIDEOS_PER_PRODUCT,
} from '@spareparts/contracts/tenant';

import {
  useMerchantMediaUpdateMutation,
  useMerchantMediaDetachMutation,
  describeMerchantMediaFileRejection,
  runMerchantMediaUploadPipeline,
  MERCHANT_MEDIA_LIMITS,
  type MerchantMediaUploadMeta,
  type MerchantProductMediaEntry,
} from '../../lib/catalog';

type MediaAction =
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

const queuePhaseLabels: Partial<Record<UploadQueuePhase, string>> = {
  queued: 'Waiting',
  preparing: 'Preparing',
  uploading: 'Uploading',
  confirming: 'Verifying',
  finalizing: 'Attaching',
  completed: 'Added',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** One file awaiting batch confirmation, with its own alt text state. */
interface PendingBatchFile {
  key: string;
  file: File;
  isImage: boolean;
  altText: string;
}

function batchKey(file: File, index: number): string {
  return `${file.name}-${file.size}-${index}`;
}

/**
 * Renders the product media card with the multi-file upload pipeline and
 * ordering controls.
 */
export function ProductMediaSection({
  productId,
  media,
  canEdit,
  mutationsSuppressed,
}: ProductMediaSectionProps) {
  const queryClient = useQueryClient();
  const updateMutation = useMerchantMediaUpdateMutation(productId);
  const detachMutation = useMerchantMediaDetachMutation(productId);

  const execute = useCallback(
    async (
      item: UploadQueueItem<File>,
      callbacks: Parameters<typeof runMerchantMediaUploadPipeline>[0]['callbacks'],
    ) => {
      await runMerchantMediaUploadPipeline({ productId, item, callbacks });
      await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.product(productId) });
    },
    [productId, queryClient],
  );
  const queue = useUploadQueue<File>(execute, { concurrency: 2 });

  const [action, setAction] = useState<MediaAction | null>(null);
  const [batch, setBatch] = useState<PendingBatchFile[] | null>(null);
  const [batchReason, setBatchReason] = useState('');
  const [batchRejections, setBatchRejections] = useState<string[]>([]);
  const [altInput, setAltInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [reorderReason, setReorderReason] = useState<string | null>(null);
  const altFocusRef = useRef<HTMLInputElement>(null);

  const editable = canEdit && !mutationsSuppressed;
  const sorted = [...media].sort((a, b) => a.position - b.position);
  const reasonValid = batchReason.trim().length >= 10;
  const batchAltValid =
    batch !== null && batch.every((entry) => !entry.isImage || entry.altText.trim().length > 0);

  const activeItems = queue.items.filter((item) => item.phase !== 'cancelled');
  const finishedCount = activeItems.filter((item) => item.phase === 'completed').length;

  function resetDialog() {
    setAction(null);
    setAltInput('');
    setReasonInput('');
    setOutcome(null);
    updateMutation.reset();
    detachMutation.reset();
  }

  function closeDialog(open: boolean) {
    if (open) return;
    resetDialog();
  }

  function onFilesPicked(files: File[]) {
    if (!editable || files.length === 0) return;
    const accepted: PendingBatchFile[] = [];
    const rejected: string[] = [];
    // Capacity is enforced server-side per kind; pre-validating here keeps
    // the batch dialog honest about what can actually attach.
    let imageRoom =
      TENANT_MEDIA_MAX_IMAGES_PER_PRODUCT -
      media.filter((entry) => entry.asset.kind === 'image').length -
      queue.items.filter(
        (item) =>
          item.file.type.startsWith('image/') &&
          item.phase !== 'failed' &&
          item.phase !== 'cancelled',
      ).length;
    let videoRoom =
      TENANT_MEDIA_MAX_VIDEOS_PER_PRODUCT -
      media.filter((entry) => entry.asset.kind === 'video').length -
      queue.items.filter(
        (item) =>
          item.file.type.startsWith('video/') &&
          item.phase !== 'failed' &&
          item.phase !== 'cancelled',
      ).length;
    files.forEach((file, index) => {
      const rejection = describeMerchantMediaFileRejection(file);
      if (rejection) {
        rejected.push(rejection);
        return;
      }
      const isImage = !file.type.startsWith('video/');
      if (isImage && imageRoom <= 0) {
        rejected.push(
          `${file.name} exceeds the ${TENANT_MEDIA_MAX_IMAGES_PER_PRODUCT}-image limit for this product.`,
        );
        return;
      }
      if (!isImage && videoRoom <= 0) {
        rejected.push(
          `${file.name} exceeds the ${TENANT_MEDIA_MAX_VIDEOS_PER_PRODUCT}-video limit for this product.`,
        );
        return;
      }
      if (isImage) imageRoom -= 1;
      else videoRoom -= 1;
      accepted.push({
        key: batchKey(file, index),
        file,
        isImage,
        altText: '',
      });
    });
    setBatchRejections(rejected);
    if (accepted.length === 0) return;
    setBatch(accepted);
    setBatchReason('');
  }

  /**
   * Computes the first free gallery positions for a batch, accounting for
   * positions already claimed by in-flight uploads. Assigning positions in
   * selection order at confirm time keeps the gallery ordering deterministic
   * even when concurrent transfers complete out of order.
   */
  function nextFreePositions(count: number): number[] {
    const taken = new Set<number>(media.map((entry) => entry.position));
    for (const item of queue.items) {
      if (item.phase === 'failed' || item.phase === 'cancelled') continue;
      const position = (item.meta as MerchantMediaUploadMeta | undefined)?.position;
      if (typeof position === 'number') taken.add(position);
    }
    const positions: number[] = [];
    let candidate = 0;
    while (positions.length < count) {
      if (!taken.has(candidate)) positions.push(candidate);
      candidate += 1;
    }
    return positions;
  }

  function confirmBatch() {
    if (!batch || !reasonValid || !batchAltValid) return;
    const reason = batchReason.trim();
    const positions = nextFreePositions(batch.length);
    // Per-file metadata is attached synchronously at enqueue time through
    // the factory, so the pipeline never observes a file without its alt
    // text even when the first lane starts immediately. The position travels
    // in selection order: the batch array order IS the user's chosen order.
    queue.enqueue(
      batch.map((entry) => entry.file),
      (file, index) => {
        const entry = batch.find((candidate) => candidate.file === file);
        return {
          altText: entry?.altText.trim() ?? '',
          reason,
          position: positions[index],
        } satisfies MerchantMediaUploadMeta;
      },
    );
    setBatch(null);
    setBatchReason('');
    setBatchRejections([]);
  }

  function confirmAltEdit() {
    if (action?.kind !== 'alt' || !altInput.trim() || reasonInput.trim().length < 10) return;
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
    if (action?.kind !== 'remove' || reasonInput.trim().length < 10) return;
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
  const singleReasonValid = reasonInput.trim().length >= 10;
  const isSubmitting = updateMutation.isPending || detachMutation.isPending;

  return (
    <MerchantCard icon={<Images aria-hidden="true" />} title="Media">
      {sorted.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No media yet. Product photos and videos appear in the storefront in this order; the first
          image is the primary visual.
        </p>
      ) : (
        <ul
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4"
          aria-label="Product media gallery"
        >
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
                      aria-label={`Move ${entry.altText ?? entry.asset.altText ?? `media ${index + 1}`} earlier`}
                      disabled={index === 0 || updateMutation.isPending}
                      onClick={() => move(entry, -1)}
                    >
                      <ArrowLeft aria-hidden="true" className="size-3.5" />
                    </MerchantButton>
                    <MerchantButton
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${entry.altText ?? entry.asset.altText ?? `media ${index + 1}`} later`}
                      disabled={index === sorted.length - 1 || updateMutation.isPending}
                      onClick={() => move(entry, 1)}
                    >
                      <ArrowRight aria-hidden="true" className="size-3.5" />
                    </MerchantButton>
                    <MerchantButton
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit alt text for ${entry.altText ?? entry.asset.altText ?? `media ${index + 1}`}`}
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
                      aria-label={`Remove ${entry.altText ?? entry.asset.altText ?? `media ${index + 1}`} media`}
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

      {activeItems.length > 0 ? (
        <div className="mt-4 rounded-md border bg-muted/20 p-3" aria-label="Upload queue">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium">
              Uploads ({finishedCount} of {activeItems.length} added)
            </p>
            {activeItems.some((item) => item.phase === 'completed') ? (
              <button
                type="button"
                className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                onClick={() => queue.clearFinished()}
              >
                Clear finished
              </button>
            ) : null}
          </div>
          <ul className="mt-2 space-y-2">
            {activeItems.map((item) => (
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
                        {queuePhaseLabels[item.phase]}
                      </span>
                    )}
                    {item.phase === 'failed' ? (
                      <>
                        <MerchantButton
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Retry ${item.fileName}`}
                          onClick={() => queue.retry(item.id)}
                        >
                          <RotateCcw aria-hidden="true" className="size-3" />
                        </MerchantButton>
                        <MerchantButton
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Dismiss ${item.fileName}`}
                          onClick={() => queue.remove(item.id)}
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
                        onClick={() => queue.cancel(item.id)}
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
                    {item.error?.startsWith('transfer-failed')
                      ? 'The transfer did not finish. Check your connection and retry.'
                      : (item.error ?? 'The upload failed.')}
                    {item.correlationReference ? ` Reference ${item.correlationReference}.` : ''}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {editable ? (
        <div className="mt-4 border-t pt-4">
          <UploadDropzone
            accept="image/jpeg,image/png,image/webp,video/mp4"
            multiple
            onFiles={onFilesPicked}
            label={
              <span className="inline-flex items-center gap-1.5">
                <ImagePlus aria-hidden="true" className="size-4" />
                Drop images or videos here, or browse
              </span>
            }
            hint="JPEG, PNG, or WebP up to 10 MB each. MP4 up to 100 MB. You can add several files at once."
          />
          {batchRejections.length > 0 ? (
            <ul className="mt-2 space-y-0.5" role="alert">
              {batchRejections.map((rejection) => (
                <li key={rejection} className="text-xs text-destructive">
                  {rejection}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {batch ? (
        <GovernanceActionDialog
          actionLabel={`Add ${batch.length} ${batch.length === 1 ? 'file' : 'files'}`}
          confirmDisabled={!reasonValid || !batchAltValid}
          description={`${batch.length === 1 ? 'The file uploads' : 'Each file uploads'} directly to storage, then attaches to this product. One governance reason covers the whole batch; every image needs its own alt text.`}
          isSubmitting={false}
          onConfirm={confirmBatch}
          onOpenChange={(open) => {
            if (!open) {
              setBatch(null);
              setBatchReason('');
            }
          }}
          open
          outcome={null}
          requiredPermission="act:catalog"
          scopeItems={[
            { label: 'Files', value: `${batch.length}` },
            {
              label: 'Total size',
              value: `${(batch.reduce((sum, entry) => sum + entry.file.size, 0) / (1024 * 1024)).toFixed(2)} MB`,
            },
            { label: 'Result', value: 'Media attached in queue order' },
          ]}
          title={batch.length === 1 ? 'Add media' : `Add ${batch.length} media files`}
        >
          <ul className="space-y-3">
            {batch.map((entry, index) => (
              <li key={entry.key} className="rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 truncate text-xs font-medium">{entry.file.name}</p>
                  <Badge variant="outline" className="text-[10px]">
                    {entry.isImage ? 'Image' : 'Video'}
                  </Badge>
                </div>
                <Field className="mt-2 grid gap-1.5">
                  <FieldLabel className="text-xs font-medium" htmlFor={`batch-alt-${index}`}>
                    Alt text{entry.isImage ? '' : ' (optional for video)'}
                  </FieldLabel>
                  <Input
                    ref={index === 0 ? altFocusRef : undefined}
                    className="min-h-11 sm:min-h-7"
                    id={`batch-alt-${index}`}
                    onChange={(event) =>
                      setBatch((current) =>
                        current
                          ? current.map((candidate) =>
                              candidate.key === entry.key
                                ? { ...candidate, altText: event.target.value }
                                : candidate,
                            )
                          : current,
                      )
                    }
                    placeholder="Front view of brake pad set"
                    value={entry.altText}
                  />
                  {entry.isImage ? (
                    <FieldDescription>
                      Required for images so the catalog stays accessible.
                    </FieldDescription>
                  ) : null}
                </Field>
              </li>
            ))}
          </ul>
          <Field className="mt-4 grid gap-2">
            <FieldLabel className="text-xs font-medium" htmlFor="batch-reason-input">
              Governance reason
            </FieldLabel>
            <Textarea
              aria-describedby="batch-reason-help"
              className="min-h-24"
              id="batch-reason-input"
              onChange={(event) => setBatchReason(event.target.value)}
              placeholder="Enter a reason"
              value={batchReason}
            />
            <FieldDescription id="batch-reason-help">
              At least 10 characters. Saved in the audit trail for every file in this batch.
            </FieldDescription>
          </Field>
        </GovernanceActionDialog>
      ) : null}

      {dialogOpen ? (
        <GovernanceActionDialog
          actionLabel={action.kind === 'alt' ? 'Save alt text' : 'Remove media'}
          confirmDisabled={!singleReasonValid || (action.kind === 'alt' && !altInput.trim())}
          description={
            action.kind === 'remove'
              ? 'The media is detached from this product. The file itself is retained.'
              : 'Alt text describes the visual for accessibility and search.'
          }
          destructive={action.kind === 'remove'}
          isSubmitting={isSubmitting}
          onConfirm={action.kind === 'alt' ? confirmAltEdit : confirmRemove}
          onOpenChange={closeDialog}
          open
          outcome={outcome}
          pendingLabel="Working…"
          requiredPermission="act:catalog"
          scopeItems={[
            {
              label: 'Result',
              value:
                action.kind === 'remove'
                  ? 'Media detached from product'
                  : 'Media updated immediately',
            },
          ]}
          title={action.kind === 'alt' ? 'Edit alt text' : 'Remove media'}
        >
          {action.kind === 'alt' ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="media-alt-input">
                Alt text
              </FieldLabel>
              <Input
                className="min-h-11 sm:min-h-7"
                disabled={isSubmitting}
                id="media-alt-input"
                onChange={(event) => setAltInput(event.target.value)}
                placeholder="Front view of brake pad set"
                value={altInput}
              />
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
          {isSubmitting ? (
            <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground" role="status">
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              Working…
            </p>
          ) : null}
        </GovernanceActionDialog>
      ) : null}
    </MerchantCard>
  );
}
