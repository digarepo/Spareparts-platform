/**
 * License documents panel: batch upload, queue progress, document lifecycle
 * management for Ethiopian merchant compliance evidence.
 *
 * @remarks
 * - **Scope:** merchant-dashboard settings documents route.
 * - **Authority:** documents are private verification evidence; the panel
 *   never exposes them to customers or fabricates review state.
 * - **Invariants:** interrupted uploads are finishable with the same file or
 *   removable, never silently resubmitted; batch classification is explicit
 *   per file before transfer begins.
 */

import { useCallback, useRef, useState, type ReactNode } from 'react';

import { useQueryClient } from '@tanstack/react-query';

import { Badge } from '@spareparts/ui/components/ui/badge';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { RotateCcw, X } from 'lucide-react';

import { UploadDropzone } from '@spareparts/ui/components/ui/upload-dropzone';
import { useUploadQueue } from '@spareparts/ui/hooks/use-upload-queue';
import type { UploadQueueItem, UploadPipelineCallbacks } from '@spareparts/ui/lib/upload-queue';

import { MerchantButton } from '../page/merchant-button';
import { describeAdminError } from '../../lib/errors/error-view';
import { ApiError } from '../../lib/api/errors';
import { formatDate } from '../../lib/format';
import {
  useMerchantComplianceDeleteMutation,
  useMerchantComplianceDocumentsQuery,
  useMerchantComplianceResumeMutation,
  useMerchantComplianceUploadMutation,
  runMerchantComplianceUploadPipeline,
} from '../../lib/settings';
import { merchantQueryKeys } from '../../lib/query/keys';
import { formatStatusLabel } from '../../lib/status';

type DocumentType = 'business_license' | 'commercial_registration' | 'tin_certificate';

/**
 * Renders the complete license-document workflow for one store.
 *
 * @param props - Component props.
 * @param props.canAct - Whether the actor holds the settings action permission.
 * @returns The documents panel element.
 */
export function LicenseDocumentsPanel({ canAct }: { canAct: boolean }) {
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

  const [documentType, setDocumentType] = useState<DocumentType>('business_license');
  // Files awaiting batch confirmation. Each entry carries its own document
  // classification so one batch can mix licenses, registrations and
  // certificates; the section-level selector seeds the per-file default.
  const [pendingBatch, setPendingBatch] = useState<Array<{
    key: string;
    file: File;
    documentType: DocumentType;
  }> | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<{
    id: string;
    documentType: DocumentType;
  } | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [resumeTarget, setResumeTarget] = useState<string | null>(null);
  const resumeInputRef = useRef<HTMLInputElement | null>(null);
  const [, setUploadProgress] = useState<number | null>(null);

  function describeUploadFailure(error: unknown): string {
    // Transfer failures carry an operations correlation reference in their
    // own message; api errors render through the safe error vocabulary.
    if (error instanceof Error && !(error instanceof ApiError) && error.message) {
      return error.message;
    }
    return describeAdminError(error).description;
  }

  async function viewDocument(documentId: string) {
    const { getStoredAccessToken } = await import('../../lib/auth/session-storage');
    const { API_BASE_URL } = await import('../../lib/api/config');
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

  return (
    <div>
      {canAct ? (
        <div className="mb-4 rounded-lg border bg-muted/30 p-3">
          <FieldGroup className="flex flex-col gap-3">
            <Field className="sm:max-w-xs">
              <FieldLabel htmlFor="document-type">Default document type</FieldLabel>
              <Select
                value={documentType}
                onValueChange={(value) => setDocumentType(value as DocumentType)}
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
        <GroupedDocuments
          documents={documentsQuery.data.documents}
          renderDocument={(document) => (
<li
  key={document.id}
  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
>
  <div className="min-w-0">
    <p className="truncate text-sm font-medium">{document.fileName}</p>
    <p className="text-xs text-muted-foreground">
      {formatStatusLabel(document.documentType)} · {formatDate(document.createdAt)}
    </p>
    {document.status === 'pending_upload' ? (
      <p className="mt-1 text-xs text-warning">
        Incomplete upload. The file transfer did not finish, so this record is not
        submitted evidence. Use finish upload with the same file to complete it, or
        remove it.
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
          )}
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          No license documents uploaded yet. Platform reviewers use these documents when verifying
          your licensing profile.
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
    </div>
  );
}


type ComplianceDocument = {
  id: string;
  fileName: string;
  documentType: 'business_license' | 'commercial_registration' | 'tin_certificate';
  status: string;
  createdAt: string;
};

const DOCUMENT_TYPE_ORDER: Array<ComplianceDocument['documentType']> = [
  'business_license',
  'commercial_registration',
  'tin_certificate',
];

const DOCUMENT_TYPE_LABELS: Record<ComplianceDocument['documentType'], string> = {
  business_license: 'Business licenses',
  commercial_registration: 'Commercial registrations',
  tin_certificate: 'TIN certificates',
};

/**
 * Groups current evidence by document type and collapses superseded history.
 *
 * @remarks
 * Active and in-progress uploads are the working set reviewers act on, so
 * they lead under explicit type headings. Superseded records are historical
 * evidence: preserved for audit, collapsed by default, never deleted or
 * hidden from an authorized merchant.
 */
function GroupedDocuments({
  documents,
  renderDocument,
}: {
  documents: ComplianceDocument[];
  renderDocument: (document: ComplianceDocument) => ReactNode;
}) {
  const current = documents.filter((document) => document.status !== 'superseded');
  const historical = documents.filter((document) => document.status === 'superseded');

  const groups = DOCUMENT_TYPE_ORDER.map((type) => ({
    type,
    entries: current.filter((document) => document.documentType === type),
  })).filter((group) => group.entries.length > 0);

  // Defensive: any future document type not yet in the ordering still renders
  // under its own label rather than disappearing.
  const unknownTypes = current.filter(
    (document) => !DOCUMENT_TYPE_ORDER.includes(document.documentType),
  );

  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.type} aria-label={DOCUMENT_TYPE_LABELS[group.type]}>
          <h3 className="mb-2 text-xs font-medium text-muted-foreground">
            {DOCUMENT_TYPE_LABELS[group.type]}
          </h3>
          <ul className="space-y-2" aria-label={`${DOCUMENT_TYPE_LABELS[group.type]} documents`}>
            {group.entries.map((document) => renderDocument(document))}
          </ul>
        </section>
      ))}
      {unknownTypes.length > 0 ? (
        <section aria-label="Other documents">
          <h3 className="mb-2 text-xs font-medium text-muted-foreground">Other documents</h3>
          <ul className="space-y-2">{unknownTypes.map((document) => renderDocument(document))}</ul>
        </section>
      ) : null}
      {historical.length > 0 ? (
        <details className="rounded-lg border border-border">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring">
            Previous documents ({historical.length})
          </summary>
          <ul className="space-y-2 px-3 pb-3" aria-label="Superseded documents">
            {historical.map((document) => renderDocument(document))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
