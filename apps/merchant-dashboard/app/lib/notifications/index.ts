/**
 * Merchant notification center data hooks.
 *
 * @remarks
 * - **Scope:** recipient-owned personal data; hooks never act on orders.
 * - **Authority:** contract-validated tenant API responses.
 * - **Invariants:** unread badge state, list state, and read mutations stay
 *   consistent through query invalidation; opening a notification never
 *   mutates order state.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  MerchantNotificationListResponseSchema,
  MerchantNotificationPreferencesSchema,
  MerchantNotificationReadAllResponseSchema,
  MerchantNotificationReadResponseSchema,
  MerchantPushSubscriptionListResponseSchema,
  MerchantUnreadCountResponseSchema,
  PushVapidKeyResponseSchema,
  TenantOperatingHoursResponseSchema,
  type EnrollPushSubscriptionRequest,
  type UpdateMerchantNotificationPreferencesRequest,
} from '@spareparts/contracts/tenant';
import { z } from 'zod';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export function useMerchantNotificationsQuery(cursor?: string) {
  return useQuery({
    queryKey: merchantQueryKeys.notifications({ cursor }),
    queryFn: () =>
      apiClient.get(`/tenant/notifications${cursor ? `?cursor=${cursor}` : ''}`, {
        schema: MerchantNotificationListResponseSchema,
        auth: 'required',
      }),
    staleTime: 15_000,
  });
}

export function useMerchantUnreadCountQuery(enabled = true) {
  return useQuery({
    queryKey: merchantQueryKeys.notificationUnreadCount(),
    queryFn: () =>
      apiClient.get('/tenant/notifications/unread-count', {
        schema: MerchantUnreadCountResponseSchema,
        auth: 'required',
      }),
    staleTime: 20_000,
    refetchInterval: 60_000,
    enabled,
  });
}

function useInvalidateNotifications() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.notificationsAll() });
  };
}

export function useMarkNotificationReadMutation() {
  const invalidate = useInvalidateNotifications();
  return useMutation({
    mutationFn: (entryId: string) =>
      apiClient.post(`/tenant/notifications/${entryId}/read`, undefined, {
        schema: MerchantNotificationReadResponseSchema,
        auth: 'required',
      }),
    onSuccess: invalidate,
  });
}

export function useMarkAllNotificationsReadMutation() {
  const invalidate = useInvalidateNotifications();
  return useMutation({
    mutationFn: () =>
      apiClient.post('/tenant/notifications/read-all', undefined, {
        schema: MerchantNotificationReadAllResponseSchema,
        auth: 'required',
      }),
    onSuccess: invalidate,
  });
}

export function useNotificationPreferencesQuery() {
  return useQuery({
    queryKey: merchantQueryKeys.notificationPreferences(),
    queryFn: () =>
      apiClient.get('/tenant/notification-preferences', {
        schema: MerchantNotificationPreferencesSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

export function useUpdateNotificationPreferencesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateMerchantNotificationPreferencesRequest) =>
      apiClient.patch('/tenant/notification-preferences', body, {
        schema: MerchantNotificationPreferencesSchema,
        auth: 'required',
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(merchantQueryKeys.notificationPreferences(), data);
    },
  });
}

export function usePushVapidKeyQuery(enabled = true) {
  return useQuery({
    queryKey: merchantQueryKeys.pushVapidKey(),
    queryFn: () =>
      apiClient.get('/tenant/push-subscriptions/vapid-key', {
        schema: PushVapidKeyResponseSchema,
        auth: 'required',
      }),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function usePushSubscriptionsQuery() {
  return useQuery({
    queryKey: merchantQueryKeys.pushSubscriptions(),
    queryFn: () =>
      apiClient.get('/tenant/push-subscriptions', {
        schema: MerchantPushSubscriptionListResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

export function useEnrollPushSubscriptionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: EnrollPushSubscriptionRequest) =>
      apiClient.post('/tenant/push-subscriptions', body, {
        schema: z.object({ id: z.string() }),
        auth: 'required',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.pushSubscriptions() });
    },
  });
}

export function useDeletePushSubscriptionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (subscriptionId: string) =>
      apiClient.delete(`/tenant/push-subscriptions/${subscriptionId}`, {
        schema: z.object({ deleted: z.literal(true) }),
        auth: 'required',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.pushSubscriptions() });
    },
  });
}

export function useOperatingHoursQuery() {
  return useQuery({
    queryKey: merchantQueryKeys.operatingHours(),
    queryFn: () =>
      apiClient.get('/tenant/settings/operating-hours', {
        schema: TenantOperatingHoursResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

export function useReplaceOperatingHoursMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      days: Array<{
        weekday: number;
        closed: boolean;
        openMinute: number | null;
        closeMinute: number | null;
      }>,
    ) =>
      apiClient.put(
        '/tenant/settings/operating-hours',
        { days },
        {
          schema: TenantOperatingHoursResponseSchema,
          auth: 'required',
        },
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(merchantQueryKeys.operatingHours(), data);
    },
  });
}
