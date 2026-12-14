import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantDataTable } from './merchant-data-table';
import {
  MerchantDataTableRowActions,
  createMerchantDataTableRowActionsColumn,
} from './merchant-data-table-row-actions';

interface TenantRow {
  name: string;
  status: string;
  updatedAt: string;
  risk: string;
}

const columnHelper = createMerchantDataTableColumnHelper<TenantRow>();
const columns = columnHelper.columns([
  columnHelper.accessor('name', {
    header: 'Tenant',
    meta: { label: 'Tenant', mobilePriority: 'primary', minWidth: '12rem' },
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    meta: { label: 'Status', mobilePriority: 'secondary', minWidth: '9rem' },
  }),
  columnHelper.accessor('updatedAt', {
    header: 'Updated',
    meta: { label: 'Updated', mobilePriority: 'secondary', minWidth: '11rem' },
  }),
  columnHelper.accessor('risk', {
    header: 'Risk',
    meta: { label: 'Risk', mobilePriority: 'hidden', minWidth: '9rem' },
  }),
]);

const rows: TenantRow[] = [
  { name: 'Acme Fleet', status: 'Active', updatedAt: '2026-02-01T00:00:00Z', risk: 'Low' },
  { name: 'North Parts', status: 'Suspended', updatedAt: '2026-02-02T00:00:00Z', risk: 'High' },
];

function renderTable(overrides: Partial<Parameters<typeof MerchantDataTable<TenantRow>>[0]> = {}) {
  return renderToStaticMarkup(
    <MerchantDataTable
      caption="Tenant governance records"
      columns={columns}
      data={rows}
      emptyState="No tenants match the current governance filters."
      {...overrides}
    />,
  );
}

describe('MerchantDataTable', () => {
  it('renders semantic table content, responsive metadata, toolbar, and pagination controls', () => {
    const html = renderTable({ search: { placeholder: 'Filter tenants' } });

    expect(html).toContain('<table');
    expect(html).toContain('<caption');
    expect(html).toContain('Tenant governance records');
    expect(html).toContain('Tenant');
    expect(html).toContain('Acme Fleet');
    expect(html).toContain('North Parts');
    expect(html).toContain('type="search"');
    expect(html).toContain('Filter tenants');
    expect(html).toContain('Columns');
    expect(html).toContain('min-h-11 w-20 sm:min-h-7');
    expect(html).toContain('size-11 sm:size-8');
    expect(html).toContain('Showing 1-2 of 2');
    expect(html).toContain('Page 1 of 1');
    expect(html).toContain('aria-label="Go to next page"');
    expect(html).toContain('min-width:12rem');
  });

  it('renders explicit loading skeleton rows instead of implying unavailable data', () => {
    const html = renderTable({ isLoading: true, data: [], loadingRowCount: 3 });

    expect(html).toContain('animate-pulse');
    expect(html).not.toContain('No tenants match');
    expect(html).not.toContain('Acme Fleet');
  });

  it('renders caller-owned empty state across the visible columns', () => {
    const html = renderTable({ data: [] });

    expect(html).toContain('No tenants match the current governance filters.');
    expect(html).toContain('colSpan="4"');
  });

  it('supports unpaginated operational tables without rendering pagination chrome', () => {
    const html = renderTable({ pagination: false });

    expect(html).toContain('Acme Fleet');
    expect(html).toContain('North Parts');
    expect(html).not.toContain('Rows per page');
    expect(html).not.toContain('aria-label="Go to next page"');
  });

  it('represents server pagination honestly without fabricating an unknown total', () => {
    const html = renderTable({
      pagination: {
        mode: 'server',
        pageIndex: 1,
        pageSize: 10,
        rowCount: -1,
      },
    });

    expect(html).toContain('Showing 11-12');
    expect(html).not.toContain('of -1');
    expect(html).toContain('Page 2');
  });

  it('renders sortable column affordances with accessible sort state', () => {
    const html = renderTable();

    expect(html).toContain('aria-label="Sort by Tenant"');
  });

  it('uses stacked mobile cards only when explicitly selected while retaining desktop table markup', () => {
    const html = renderTable({ mobileLayout: 'cards' });

    expect(html).toContain('data-testid="merchant-data-table-mobile-cards"');
    expect(html).toContain('md:hidden');
    expect(html).toContain('max-md:hidden');
    expect(html).toContain('<article');
    expect(html).toContain('<dl');
    expect(html).toContain('Suspended');
  });

  it('keeps comparison tables horizontal by default and can pin the first column', () => {
    const html = renderTable({ stickyFirstColumn: true });

    expect(html).not.toContain('data-testid="merchant-data-table-mobile-cards"');
    expect(html).toContain('sticky left-0');
    expect(html).toContain('overflow-x-auto');
  });

  it('renders caller-owned degraded context ahead of table controls', () => {
    const html = renderTable({ banner: <div>Partial tenant data</div> });

    expect(html).toContain('Partial tenant data');
    expect(html.indexOf('Partial tenant data')).toBeLessThan(html.indexOf('type="search"'));
  });

  it('supports controlled column filtering without embedding filter UI or data fetching', () => {
    const html = renderTable({
      filtering: { state: [{ id: 'status', value: 'Active' }] },
    });

    expect(html).toContain('Acme Fleet');
    expect(html).not.toContain('North Parts');
    expect(html).toContain('Showing 1-1 of 1');
  });

  it('can keep headers sticky for long unpaginated tables', () => {
    const html = renderTable({ pagination: false, stickyHeader: true });

    expect(html).toContain('[&amp;_th]:sticky');
    expect(html).toContain('[&amp;_th]:top-0');
  });

  it('exposes keyboard-focusable row activation without adding operational actions implicitly', () => {
    const html = renderTable({
      onRowClick: () => undefined,
      rowClickLabel: (row) => `Open detail for ${row.name}`,
    });

    expect(html).toContain('Open detail for Acme Fleet');
    expect(html).not.toContain('aria-label="Open detail for Acme Fleet"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('cursor-pointer');
    expect(html).not.toContain('Open actions for this row');
  });

  it('supports a standard accessible row-actions column without sorting or hiding it', () => {
    const html = renderTable({
      columns: [
        ...columns,
        createMerchantDataTableRowActionsColumn<TenantRow>({
          actions: [
            { id: 'review', label: 'Review tenant', onSelect: () => undefined },
            {
              id: 'suspend',
              label: 'Suspend tenant',
              destructive: true,
              disabled: (row) => row.status === 'Suspended',
              onSelect: () => undefined,
            },
          ],
        }),
      ],
    });

    expect(html).toContain('Actions');
    expect(html).toContain('aria-label="Open actions for this row"');
    expect(html).toContain('min-width:4.5rem');
    expect(html.match(/aria-label="Open actions for this row"/g)).toHaveLength(2);
  });

  it('renders no row-action trigger when every action is hidden for the row', () => {
    const html = renderToStaticMarkup(
      <MerchantDataTableRowActions
        actions={[
          { id: 'hidden', label: 'Hidden action', hidden: true, onSelect: () => undefined },
        ]}
        row={rows[0]!}
      />,
    );

    expect(html).toBe('');
  });
});
