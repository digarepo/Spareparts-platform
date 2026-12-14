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

export function useMerchantComplianceUploadMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      documentType: 'business_license' | 'commercial_registration' | 'tin_certificate';
      file: File;
      replacesDocumentId?: string;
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

      const uploadResponse = await fetch(intent.uploadUrl, {
        method: intent.uploadMethod,
        headers: intent.uploadHeaders,
        body: input.file,
      });
      if (!uploadResponse.ok) {
        throw new Error('The document upload failed before completion. No document was recorded.');
      }

      const { z } = await import('zod');
      return apiClient.post(
        `/tenant/settings/documents/${encodeURIComponent(intent.documentId)}/complete`,
        input.replacesDocumentId ? { replacesDocumentId: input.replacesDocumentId } : {},
        {
          schema: z.object({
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
          }),
          auth: 'required',
        },
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [...merchantQueryKeys.settings(), 'compliance-documents'],
      });
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.dashboard() });
    },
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
