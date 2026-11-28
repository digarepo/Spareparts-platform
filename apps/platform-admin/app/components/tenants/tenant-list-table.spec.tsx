import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/errors';
import type { AdminTenantListResponse } from '../../lib/tenants';
import { AdminTenantListTable } from './tenant-list-table';

const response: AdminTenantListResponse = {
  tenants: [
    {
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'active',
      createdAt: '2026-11-20T10:20:30.000Z',
    },
    {
      id: 'tenant_2',
      name: 'North Auto',
      status: 'suspended',
      createdAt: '2026-11-21T08:00:00.000Z',
    },
  ],
  pagination: { page: 1, pageSize: 10, total: 2, totalPages: 1 },
};

function renderTable(overrides: Partial<Parameters<typeof AdminTenantListTable>[0]> = {}) {
  return renderToStaticMarkup(
    <AdminTenantListTable
      data={response}
      dataUpdatedAt={Date.parse('2026-11-28T12:00:00.000Z')}
      error={undefined}
      hasActiveFilters={false}
      isError={false}
      isPending={false}
      onOpenTenant={() => undefined}
      onPaginationChange={() => undefined}
      onRetry={() => undefined}
      pageIndex={0}
      pageSize={10}
      {...overrides}
    />,
  );
}

describe('AdminTenantListTable', () => {
  it('renders the required minimal tenant columns with read-only row affordances', () => {
    const html = renderTable({
      onOpenTenant: vi.fn(),
      onPaginationChange: vi.fn(),
    });

    expect(html).toContain('Tenant name');
    expect(html).toContain('Tenant ID');
    expect(html).toContain('Status');
    expect(html).toContain('Created at');
    expect(html).toContain('Acme Parts');
    expect(html).toContain('tenant_1');
    expect(html).toContain('Active');
    expect(html).toContain('Suspended');
    expect(html).toContain('20 Nov 2026, 10:20:30 UTC');
    expect(html).toContain('dateTime="2026-11-20T10:20:30.000Z"');
    expect(html).toContain('Open tenant detail for Acme Parts');
    expect(html).toContain('tabindex="0"');
    expect(html).not.toContain('Open actions for this row');
  });

  it('uses explicit no-results copy without implying hidden data', () => {
    const html = renderTable({
      data: { ...response, tenants: [] },
      hasActiveFilters: true,
    });

    expect(html).toContain('No tenants found');
    expect(html).toContain('No tenants match the current search and filters');
  });

  it('renders a safe error empty state when no verified rows exist', () => {
    const html = renderTable({
      data: undefined,
      error: new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'The API is unreachable.' }),
      isError: true,
    });

    expect(html).toContain('Platform API unavailable');
    expect(html).not.toContain('No replacement or guessed data is shown.');
    expect(html).not.toContain('Go to next page');
    expect(html).not.toContain('Acme Parts');
  });

  it('keeps server pagination honest through caller-owned totals', () => {
    const html = renderTable();

    expect(html).toContain('Showing 1-2 of 2');
    expect(html).toContain('Page 1 of 1');
  });
});
