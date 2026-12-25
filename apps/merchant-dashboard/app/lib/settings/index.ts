import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TenantSettingsMutationResponseSchema,
  TenantSettingsSchema,
} from '@spareparts/contracts/tenant';

import { sha256Hex, uploadFileWithProgress } from '@spareparts/ui/lib/upload-transfer';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export function merchantSettingsQueryOptions() {
  return {
    queryKey: merchantQueryKeys.settings(),
    queryFn: () =>
      apiClient.get('/tenant/settings', {
        schema: TenantSettingsSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

export function useMerchantSettingsQuery() {
  return useQuery(merchantSettingsQueryOptions());
}

export function useMerchantUpdateSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, string | null | undefined> & { reason: string }) =>
      apiClient.patch('/tenant/settings', input, {
        schema: TenantSettingsMutationResponseSchema,
        auth: 'required',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.settings() });
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.dashboard() });
    },
  });
}

/** Compliance document hooks (licensing evidence uploads). */
export function useMerchantComplianceDocumentsQuery() {
  return useQuery({
    queryKey: [...merchantQueryKeys.settings(), 'compliance-documents'],
    queryFn: async () => {
      const { TenantComplianceDocumentListResponseSchema } =
        await import('@spareparts/contracts/tenant');
      return apiClient.get('/tenant/settings/documents', {
        schema: TenantComplianceDocumentListResponseSchema,
        auth: 'required',
      });
    },
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

const complianceCompleteSchema = async () => {
  const { z } = await import('zod');
  return z.object({
    document: z.object({
      id: z.string(),
      documentType: z.string(),
      status: z.string(),
      fileName: z.string(),
      contentType: z.string(),
      byteSize: z.number(),
      uploadedBy: z.string(),
      createdAt: z.string(),
    }),
    correlationReference: z.string(),
  });
};

/**
 * Transfers the bytes for one issued intent and completes the document.
 *
 * @remarks Failure feedback carries the intent's correlation reference so
 * operations can trace incomplete uploads; bytes are verified server-side
 * at completion, so an interrupted transfer can never become evidence.
 */
async function transferAndComplete(input: {
  intent: {
    documentId: string;
    uploadUrl: string;
    uploadMethod: string;
    uploadHeaders: Record<string, string>;
    correlationReference: string;
  };
  file: File;
  completeBody: Record<string, string>;
  onProgress?: (fraction: number) => void;
}) {
  try {
    await uploadFileWithProgress({
      uploadUrl: input.intent.uploadUrl,
      uploadMethod: input.intent.uploadMethod,
      uploadHeaders: input.intent.uploadHeaders,
      file: input.file,
      onProgress: input.onProgress,
    });
  } catch {
    throw new Error(
      `The file transfer did not finish. Nothing was submitted as evidence. Use finish upload to continue the same document. Reference ${input.intent.correlationReference}.`,
    );
  }

  const schema = await complianceCompleteSchema();
  return apiClient.post(
    `/tenant/settings/documents/${encodeURIComponent(input.intent.documentId)}/complete`,
    input.completeBody,
    { schema, auth: 'required' },
  );
}

function useInvalidateComplianceDocuments() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({
      queryKey: [...merchantQueryKeys.settings(), 'compliance-documents'],
    });
    void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.dashboard() });
  };
}

/** Per-file metadata carried through the compliance upload queue. */
export interface MerchantComplianceUploadMeta {
  documentType: 'business_license' | 'commercial_registration' | 'tin_certificate';
}

/**
 * Runs the compliance pipeline for one queued file: intent, byte transfer
 * with progress, then server-side verification at the completion boundary.
 *
 * @remarks Unlike media, compliance completion is the final step — there is
 * no attach. Transfer failure keeps the server-side dedupe row in
 * `pending_upload`, so a retry of the same file converges on the same
 * document rather than duplicating evidence.
 */
export async function runMerchantComplianceUploadPipeline(input: {
  item: { file: File; meta?: unknown };
  callbacks: {
    setPhase: (phase: 'preparing' | 'uploading' | 'finalizing') => void;
    setProgress: (fraction: number) => void;
    setCorrelationReference: (reference: string) => void;
    signal: AbortSignal;
  };
}): Promise<void> {
  const meta = input.item.meta as MerchantComplianceUploadMeta;
  const file = input.item.file;

  input.callbacks.setPhase('preparing');
  const { TenantComplianceUploadIntentResponseSchema } =
    await import('@spareparts/contracts/tenant');
  const intent = await apiClient.post(
    '/tenant/settings/documents/upload-intents',
    {
      documentType: meta.documentType,
      fileName: file.name,
      contentType: file.type,
      byteSize: file.size,
      contentSha256: await sha256Hex(file),
    },
    { schema: TenantComplianceUploadIntentResponseSchema, auth: 'required' },
  );
  input.callbacks.setCorrelationReference(intent.correlationReference);

  input.callbacks.setPhase('uploading');
  try {
    await uploadFileWithProgress({
      uploadUrl: intent.uploadUrl,
      uploadMethod: intent.uploadMethod,
      uploadHeaders: intent.uploadHeaders,
      file,
      onProgress: input.callbacks.setProgress,
      signal: input.callbacks.signal,
    });
  } catch {
    throw new Error(
      `The file transfer did not finish. Nothing was submitted as evidence. Reference ${intent.correlationReference}.`,
    );
  }

  input.callbacks.setPhase('finalizing');
  const schema = await complianceCompleteSchema();
  await apiClient.post(
    `/tenant/settings/documents/${encodeURIComponent(intent.documentId)}/complete`,
    {},
    { schema, auth: 'required' },
  );
}

export function useMerchantComplianceUploadMutation() {
  const invalidate = useInvalidateComplianceDocuments();
  return useMutation({
    mutationFn: async (input: {
      documentType: 'business_license' | 'commercial_registration' | 'tin_certificate';
      file: File;
      replacesDocumentId?: string;
      onProgress?: (fraction: number) => void;
    }) => {
      const { TenantComplianceUploadIntentResponseSchema } =
        await import('@spareparts/contracts/tenant');
      const intent = await apiClient.post(
        '/tenant/settings/documents/upload-intents',
        {
          documentType: input.documentType,
          fileName: input.file.name,
          contentType: input.file.type,
          byteSize: input.file.size,
          contentSha256: await sha256Hex(input.file),
        },
        { schema: TenantComplianceUploadIntentResponseSchema, auth: 'required' },
      );

      return transferAndComplete({
        intent,
        file: input.file,
        completeBody: input.replacesDocumentId
          ? { replacesDocumentId: input.replacesDocumentId }
          : {},
        onProgress: input.onProgress,
      });
    },
    onSuccess: invalidate,
    onError: invalidate,
  });
}

/**
 * Finishes one incomplete upload against its existing document row.
 *
 * @remarks Resume never creates a duplicate: the server re-signs the upload
 * target for the original object key, the bytes transfer, and the normal
 * completion boundary activates the same document.
 */
export function useMerchantComplianceResumeMutation() {
  const invalidate = useInvalidateComplianceDocuments();
  return useMutation({
    mutationFn: async (input: {
      documentId: string;
      file: File;
      onProgress?: (fraction: number) => void;
    }) => {
      const { TenantComplianceUploadIntentResponseSchema } =
        await import('@spareparts/contracts/tenant');
      const intent = await apiClient.post(
        `/tenant/settings/documents/${encodeURIComponent(input.documentId)}/resume`,
        {},
        { schema: TenantComplianceUploadIntentResponseSchema, auth: 'required' },
      );

      return transferAndComplete({
        intent,
        file: input.file,
        completeBody: {},
        onProgress: input.onProgress,
      });
    },
    onSuccess: invalidate,
    onError: invalidate,
  });
}

/** Soft-delete one compliance document. */
export function useMerchantComplianceDeleteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) =>
      apiClient.delete(`/tenant/settings/documents/${encodeURIComponent(documentId)}`, {
        auth: 'required',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [...merchantQueryKeys.settings(), 'compliance-documents'],
      });
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.dashboard() });
    },
  });
}

/** Personal profile hooks (signed-in staff member). */
export function useMerchantProfileQuery() {
  return useQuery({
    queryKey: [...merchantQueryKeys.settings(), 'personal-profile'],
    queryFn: async () => {
      const { TenantProfileResponseSchema } = await import('@spareparts/contracts/tenant');
      return apiClient.get('/tenant/profile', {
        schema: TenantProfileResponseSchema,
        auth: 'required',
      });
    },
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

export function useMerchantUpdateProfileMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: Record<string, string | null | undefined>) => {
      const { TenantProfileResponseSchema } = await import('@spareparts/contracts/tenant');
      return apiClient.patch('/tenant/profile', input, {
        schema: TenantProfileResponseSchema,
        auth: 'required',
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.settings() });
    },
  });
}

/* -------------------------------------------------------------------------
 * Merchant brand logo lifecycle (Release 1).
 * The logo uses the same single-use direct-to-storage pipeline as catalog
 * media; completion atomically swaps the tenant brand reference server-side.
 * ------------------------------------------------------------------------- */

/**
 * Uploads and activates one brand logo file.
 *
 * @remarks The upload is a three-step governed pipeline: declare intent with
 * the content digest, transfer bytes direct-to-storage, then confirm. The
 * server activates the asset and retires any replaced logo in one commit.
 */
export async function uploadMerchantLogo(input: {
  file: File;
  reason: string;
  onProgress?: (fraction: number) => void;
}): Promise<{ logoUrl: string | null; correlationReference: string }> {
  const { TenantLogoUploadIntentResponseSchema, TenantLogoMutationResponseSchema } =
    await import('@spareparts/contracts/tenant');

  const intent = await apiClient.post(
    '/tenant/settings/logo/upload-intents',
    {
      fileName: input.file.name,
      contentType: input.file.type,
      byteSize: input.file.size,
      contentSha256: await sha256Hex(input.file),
    },
    { schema: TenantLogoUploadIntentResponseSchema, auth: 'required' },
  );

  try {
    await uploadFileWithProgress({
      uploadUrl: intent.uploadUrl,
      uploadMethod: intent.uploadMethod,
      uploadHeaders: intent.uploadHeaders,
      file: input.file,
      onProgress: input.onProgress ?? (() => undefined),
      signal: new AbortController().signal,
    });
  } catch {
    throw new Error(
      `The logo transfer did not finish. Nothing was activated. Reference ${intent.correlationReference}.`,
    );
  }

  const receipt = await apiClient.post(
    '/tenant/settings/logo/complete',
    { assetId: intent.assetId, reason: input.reason },
    { schema: TenantLogoMutationResponseSchema, auth: 'required' },
  );
  return { logoUrl: receipt.logoUrl, correlationReference: receipt.correlationReference };
}

export function useMerchantLogoUploadMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: uploadMerchantLogo,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.settings() });
    },
  });
}

export function useMerchantLogoRemoveMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { reason: string }) => {
      const { TenantLogoMutationResponseSchema } = await import('@spareparts/contracts/tenant');
      return await apiClient.delete('/tenant/settings/logo', {
        schema: TenantLogoMutationResponseSchema,
        auth: 'required',
        body: input,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.settings() });
    },
  });
}
