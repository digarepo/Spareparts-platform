import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TenantSettingsMutationResponseSchema,
  TenantSettingsSchema,
} from '@spareparts/contracts/tenant';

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

/**
 * Uploads file bytes to a signed target with progress events.
 *
 * @remarks `fetch` cannot report upload progress in browsers; XHR is used
 * strictly for the byte transfer so merchants see honest progress on slow
 * links. The upload URL is itself the authorization (signed intent), so no
 * cookies or headers beyond the contract are attached.
 */
function uploadFileWithProgress(input: {
  uploadUrl: string;
  uploadMethod: string;
  uploadHeaders: Record<string, string>;
  file: File;
  onProgress?: (fraction: number) => void;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && input.onProgress) {
        input.onProgress(event.loaded / event.total);
      }
    });
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`transfer-failed:${xhr.status}`));
    });
    xhr.addEventListener('error', () => reject(new Error('transfer-failed:network')));
    xhr.addEventListener('abort', () => reject(new Error('transfer-failed:aborted')));
    xhr.open(input.uploadMethod, input.uploadUrl);
    for (const [name, value] of Object.entries(input.uploadHeaders)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.send(input.file);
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
