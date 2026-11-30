/**
 * Defines read-only staff-directory query contracts, URL parsing, and query composition.
 *
 * @remarks
 * - **Scope:** platform-admin staff directory data access.
 * - **Authority:** validated platform staff-list API responses and shareable browser URL state.
 * - **Invariants:** list access is read-only and permission-gated, malformed URL state is ignored, and unavailable backend data is never replaced with fabricated staff.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AdminStaffAccountStatusSchema,
  AdminStaffInviteRequestSchema,
  AdminStaffInviteResponseSchema,
  AdminStaffListItemSchema,
  AdminStaffListResponseSchema,
} from '@spareparts/contracts/admin';

import { apiClient } from '../api';
import { adminQueryKeys } from '../query/keys';
import { ADMIN_QUERY_STALE_TIME } from '../query/query-client';

/** Validated staff status values currently offered as first-class list filters. */
export const adminStaffStatuses = AdminStaffAccountStatusSchema.options;

/** Validated staff summary row returned by the platform staff-list boundary. */
export const adminStaffListItemSchema = AdminStaffListItemSchema;

/** Validated staff-list response envelope. */
export const adminStaffListResponseSchema = AdminStaffListResponseSchema;

/** Validated staff-invitation request body. */
export const adminStaffInviteRequestSchema = AdminStaffInviteRequestSchema;

/** Validated staff-invitation response envelope. */
export const adminStaffInviteResponseSchema = AdminStaffInviteResponseSchema;

export type {
  AdminStaffInviteRequest,
  AdminStaffInviteResponse,
  AdminStaffListItem,
  AdminStaffListResponse,
} from '@spareparts/contracts/admin';

/** Normalized staff-list state derived from shareable URL parameters. */
export interface AdminStaffListQueryState {
  query: string;
  role: string;
  status: string;
  pageIndex: number;
  pageSize: number;
}

export const adminStaffPageSizeOptions = [10, 20, 50] as const;
export const defaultAdminStaffPageSize = 10;

function cleanParam(value: string | null, maximumLength = 255): string {
  return value?.trim().slice(0, maximumLength) ?? '';
}

function validRoleParam(value: string | null): string {
  const cleaned = cleanParam(value, 50);
  return /^[a-z0-9:_-]+$/i.test(cleaned) ? cleaned : '';
}

function validStatusParam(value: string | null): string {
  const cleaned = cleanParam(value, 80);
  return AdminStaffAccountStatusSchema.safeParse(cleaned).success ? cleaned : '';
}

function parsePositiveInteger(value: string | null): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Parses staff-list filter and pagination state from shareable URL search parameters.
 *
 * @param searchParams - Browser URL search parameters.
 * @returns Normalized query state with malformed values removed.
 */
export function parseAdminStaffListSearchParams(
  searchParams: URLSearchParams,
): AdminStaffListQueryState {
  const requestedPage = parsePositiveInteger(searchParams.get('page')) ?? 1;
  const requestedPageSize = parsePositiveInteger(searchParams.get('page_size'));
  const pageSize =
    requestedPageSize !== undefined &&
    adminStaffPageSizeOptions.includes(
      requestedPageSize as (typeof adminStaffPageSizeOptions)[number],
    )
      ? requestedPageSize
      : defaultAdminStaffPageSize;

  return {
    query: cleanParam(searchParams.get('q')),
    role: validRoleParam(searchParams.get('role')),
    status: validStatusParam(searchParams.get('status')),
    pageIndex: requestedPage - 1,
    pageSize,
  };
}

/**
 * Converts normalized URL state into the backend staff-list query shape.
 *
 * @param state - Normalized staff-list URL state.
 * @returns Stable backend filter values used by the query key and request path.
 */
export function adminStaffListFilters(state: AdminStaffListQueryState) {
  return {
    q: state.query || undefined,
    role: state.role || undefined,
    status: state.status || undefined,
    page: state.pageIndex + 1,
    pageSize: state.pageSize,
  };
}

type AdminStaffListFilters = ReturnType<typeof adminStaffListFilters>;

function staffListPath(filters: AdminStaffListFilters): string {
  const params = new URLSearchParams();
  params.set('page', String(filters.page));
  params.set('page_size', String(filters.pageSize));
  if (filters.q) params.set('q', filters.q);
  if (filters.role) params.set('role', filters.role);
  if (filters.status) params.set('status', filters.status);
  return `/admin/staff?${params.toString()}`;
}

/**
 * Creates query options for the read-only platform staff directory.
 *
 * @param state - Normalized staff-list URL state.
 * @returns TanStack Query options for the validated staff-list response.
 */
export function adminStaffQueryOptions(state: AdminStaffListQueryState) {
  const filters = adminStaffListFilters(state);
  return {
    queryKey: adminQueryKeys.staff(filters),
    queryFn: () =>
      apiClient.get(staffListPath(filters), {
        schema: adminStaffListResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.staff,
  };
}

/**
 * Subscribes to the read-only platform staff directory.
 *
 * @param state - Normalized staff-list URL state.
 * @returns The staff-list query result.
 */
export function useAdminStaffQuery(state: AdminStaffListQueryState) {
  return useQuery(adminStaffQueryOptions(state));
}

/**
 * Subscribes to the platform staff-invitation mutation.
 *
 * @returns TanStack mutation for the contract-validated staff invitation.
 * @remarks The response carries a one-time temporary password that must be
 * conveyed to the invited staff member out of band; it is never persisted
 * in query cache beyond the settled mutation result.
 */
export function useAdminStaffInviteMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: unknown) => {
      const body = AdminStaffInviteRequestSchema.parse(input);
      return apiClient.post('/admin/staff', body, {
        schema: AdminStaffInviteResponseSchema,
        auth: 'required',
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: [...adminQueryKeys.all, 'staff', 'list'],
      });
    },
  });
}
