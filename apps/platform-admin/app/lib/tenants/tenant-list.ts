/**
 * Defines read-only tenant-list query contracts, URL parsing, and query composition.
 *
 * @remarks
 * - **Scope:** platform-admin tenant directory data access.
 * - **Authority:** validated platform tenant-list API responses and shareable browser URL state.
 * - **Invariants:** list access is read-only, malformed URL state is ignored, and unavailable backend data is never replaced with fabricated tenants.
 */

import { useQuery } from '@tanstack/react-query';
import {
  AdminTenantListItemSchema,
  AdminTenantListResponseSchema,
  AdminTenantStatusSchema,
} from '@spareparts/contracts/admin';

import { apiClient } from '../api';
import { adminQueryKeys } from '../query/keys';
import { ADMIN_QUERY_STALE_TIME } from '../query/query-client';

/** Validated tenant status values currently offered as first-class list filters. */
export const adminTenantStatuses = AdminTenantStatusSchema.options;

/** Validated tenant summary row returned by the platform tenant-list boundary. */
export const adminTenantListItemSchema = AdminTenantListItemSchema;

/** Validated tenant-list response envelope. */
export const adminTenantListResponseSchema = AdminTenantListResponseSchema;

export type { AdminTenantListItem, AdminTenantListResponse } from '@spareparts/contracts/admin';

/** Normalized tenant-list state derived from shareable URL parameters. */
export interface AdminTenantListQueryState {
  query: string;
  status: string;
  createdFrom: string;
  createdTo: string;
  pageIndex: number;
  pageSize: number;
}

export const adminTenantPageSizeOptions = [10, 20, 50] as const;
export const defaultAdminTenantPageSize = 10;

function cleanParam(value: string | null, maximumLength = 160): string {
  return value?.trim().slice(0, maximumLength) ?? '';
}

function validStatusParam(value: string | null): string {
  const cleaned = cleanParam(value, 80);
  return AdminTenantStatusSchema.safeParse(cleaned).success ? cleaned : '';
}

function validDateParam(value: string | null): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
    ? value
    : '';
}

function parsePositiveInteger(value: string | null): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Parses tenant-list filter and pagination state from shareable URL search parameters.
 *
 * @param searchParams - Browser URL search parameters.
 * @returns Normalized query state with malformed values removed.
 */
export function parseAdminTenantListSearchParams(
  searchParams: URLSearchParams,
): AdminTenantListQueryState {
  const requestedPage = parsePositiveInteger(searchParams.get('page')) ?? 1;
  const requestedPageSize = parsePositiveInteger(searchParams.get('page_size'));
  const pageSize =
    requestedPageSize !== undefined &&
    adminTenantPageSizeOptions.includes(
      requestedPageSize as (typeof adminTenantPageSizeOptions)[number],
    )
      ? requestedPageSize
      : defaultAdminTenantPageSize;

  return {
    query: cleanParam(searchParams.get('q')),
    status: validStatusParam(searchParams.get('status')),
    createdFrom: validDateParam(searchParams.get('created_from')),
    createdTo: validDateParam(searchParams.get('created_to')),
    pageIndex: requestedPage - 1,
    pageSize,
  };
}

/**
 * Converts normalized URL state into the backend tenant-list query shape.
 *
 * @param state - Normalized tenant-list URL state.
 * @returns Stable backend filter values used by the query key and request path.
 */
export function adminTenantListFilters(state: AdminTenantListQueryState) {
  return {
    q: state.query || undefined,
    status: state.status || undefined,
    createdFrom: state.createdFrom || undefined,
    createdTo: state.createdTo || undefined,
    page: state.pageIndex + 1,
    pageSize: state.pageSize,
  };
}

type AdminTenantListFilters = ReturnType<typeof adminTenantListFilters>;

function tenantListPath(filters: AdminTenantListFilters): string {
  const params = new URLSearchParams();
  params.set('page', String(filters.page));
  params.set('page_size', String(filters.pageSize));
  if (filters.q) params.set('q', filters.q);
  if (filters.status) params.set('status', filters.status);
  if (filters.createdFrom) params.set('created_from', filters.createdFrom);
  if (filters.createdTo) params.set('created_to', filters.createdTo);
  return `/admin/tenants?${params.toString()}`;
}

/**
 * Creates query options for the read-only platform tenant directory.
 *
 * @param state - Normalized tenant-list URL state.
 * @returns TanStack Query options for the validated tenant-list response.
 */
export function adminTenantsQueryOptions(state: AdminTenantListQueryState) {
  const filters = adminTenantListFilters(state);
  return {
    queryKey: adminQueryKeys.tenants(filters),
    queryFn: () =>
      apiClient.get(tenantListPath(filters), {
        schema: adminTenantListResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.tenants,
  };
}

/**
 * Subscribes to the read-only platform tenant directory.
 *
 * @param state - Normalized tenant-list URL state.
 * @returns The tenant-list query result.
 */
export function useAdminTenantsQuery(state: AdminTenantListQueryState) {
  return useQuery(adminTenantsQueryOptions(state));
}
