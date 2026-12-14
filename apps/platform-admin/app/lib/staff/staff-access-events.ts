/**
 * Defines staff access-events query contracts, URL parsing, and query composition.
 *
 * @remarks
 * - **Scope:** platform-admin staff access-events surface data access.
 * - **Authority:** validated paginated staff access-events API responses and shareable URL state.
 * - **Invariants:** access events are read-only and permission-gated, malformed URL state is ignored, and unavailable backend data is never replaced with fabricated events.
 */

import { useQuery } from '@tanstack/react-query';
import {
  AdminStaffAccessEventsQuerySchema,
  AdminStaffAccessEventsResponseSchema,
} from '@spareparts/contracts/admin';

import { apiClient } from '../api';
import { adminQueryKeys } from '../query/keys';
import { ADMIN_QUERY_STALE_TIME } from '../query/query-client';

/** Validated staff access-events response envelope. */
export const adminStaffAccessEventsResponseSchema = AdminStaffAccessEventsResponseSchema;

export type {
  AdminStaffAccessEventEntry,
  AdminStaffAccessEventsResponse,
} from '@spareparts/contracts/admin';

/** Normalized access-events state derived from shareable URL parameters. */
export interface AdminStaffAccessEventsQueryState {
  eventType: string;
  outcome: 'success' | 'failure' | '';
  pageIndex: number;
  pageSize: number;
}

export const adminStaffAccessEventsPageSizeOptions = [10, 20, 50] as const;
export const defaultAdminStaffAccessEventsPageSize = 10;

function cleanParam(value: string | null, maximumLength = 80): string {
  return value?.trim().slice(0, maximumLength) ?? '';
}

function validEventTypeParam(value: string | null): string {
  const cleaned = cleanParam(value);
  return /^[a-z0-9_]+$/i.test(cleaned) ? cleaned : '';
}

function validOutcomeParam(value: string | null): 'success' | 'failure' | '' {
  const cleaned = cleanParam(value, 20);
  return cleaned === 'success' || cleaned === 'failure' ? cleaned : '';
}

function parsePositiveInteger(value: string | null): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Parses staff access-events filter and pagination state from shareable URL parameters.
 *
 * @param searchParams - Browser URL search parameters.
 * @returns Normalized query state with malformed values removed.
 */
export function parseAdminStaffAccessEventsSearchParams(
  searchParams: URLSearchParams,
): AdminStaffAccessEventsQueryState {
  const requestedPage = parsePositiveInteger(searchParams.get('ev_page')) ?? 1;
  const requestedPageSize = parsePositiveInteger(searchParams.get('ev_page_size'));
  const pageSize =
    requestedPageSize !== undefined &&
    adminStaffAccessEventsPageSizeOptions.includes(
      requestedPageSize as (typeof adminStaffAccessEventsPageSizeOptions)[number],
    )
      ? requestedPageSize
      : defaultAdminStaffAccessEventsPageSize;

  return {
    eventType: validEventTypeParam(searchParams.get('ev_type')),
    outcome: validOutcomeParam(searchParams.get('ev_outcome')),
    pageIndex: requestedPage - 1,
    pageSize,
  };
}

/**
 * Converts normalized URL state into the backend access-events query shape.
 *
 * @param state - Normalized URL state.
 * @returns Stable backend filter values used by the query key and request path.
 */
export function adminStaffAccessEventsFilters(state: AdminStaffAccessEventsQueryState) {
  return {
    event_type: state.eventType || undefined,
    outcome: state.outcome || undefined,
    page: state.pageIndex + 1,
    page_size: state.pageSize,
  };
}

type AdminStaffAccessEventsFilters = ReturnType<typeof adminStaffAccessEventsFilters>;

function accessEventsPath(staffId: string, filters: AdminStaffAccessEventsFilters): string {
  const params = new URLSearchParams();
  params.set('page', String(filters.page));
  params.set('page_size', String(filters.page_size));
  if (filters.event_type) params.set('event_type', filters.event_type);
  if (filters.outcome) params.set('outcome', filters.outcome);
  return `/admin/staff/${encodeURIComponent(staffId)}/access-events?${params.toString()}`;
}

/**
 * Creates query options for one staff account's paginated access events.
 *
 * @param staffId - Staff account identifier supplied by the route.
 * @param state - Normalized access-events URL state.
 * @returns TanStack Query options for the validated access-events response.
 */
export function adminStaffAccessEventsQueryOptions(
  staffId: string,
  state: AdminStaffAccessEventsQueryState,
) {
  const filters = adminStaffAccessEventsFilters(state);
  return {
    queryKey: adminQueryKeys.staffAccessEvents(staffId, filters),
    queryFn: () =>
      apiClient.get(accessEventsPath(staffId, filters), {
        schema: adminStaffAccessEventsResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.staff,
  };
}

/**
 * Subscribes to one staff account's paginated access events.
 *
 * @param staffId - Staff account identifier supplied by the route.
 * @param state - Normalized access-events URL state.
 * @returns The access-events query result.
 */
export function useAdminStaffAccessEventsQuery(
  staffId: string,
  state: AdminStaffAccessEventsQueryState,
) {
  return useQuery(adminStaffAccessEventsQueryOptions(staffId, state));
}

export { AdminStaffAccessEventsQuerySchema };
