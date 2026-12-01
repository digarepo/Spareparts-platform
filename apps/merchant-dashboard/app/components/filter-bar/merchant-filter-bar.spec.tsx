import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { MerchantFilterBar } from './merchant-filter-bar';

const filters = [
  {
    type: 'select' as const,
    key: 'state',
    label: 'Lifecycle',
    allLabel: 'All lifecycles',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'suspended', label: 'Suspended' },
    ],
  },
  { type: 'date-range' as const, key: 'updated', label: 'Updated date' },
];

function renderFilterBar(initialEntry = '/tenants') {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[initialEntry]}>
      <MerchantFilterBar
        filters={filters}
        search={{ key: 'q', label: 'Search tenants', placeholder: 'Search tenant records' }}
      />
    </MemoryRouter>,
  );
}

describe('MerchantFilterBar', () => {
  it('renders text, select, date-range, and reset controls from shareable URL state', () => {
    const html = renderFilterBar(
      '/tenants?q=acme&state=active&updated_from=2026-02-01&updated_to=2026-02-28&page=3',
    );

    expect(html).toContain('data-slot="merchant-filter-bar"');
    expect(html).toContain('role="search"');
    expect(html).toContain('data-slot="merchant-filter-bar-search"');
    expect(html).toContain('data-slot="merchant-filter-bar-select"');
    expect(html).toContain('data-slot="merchant-filter-bar-date-range"');
    expect(html).toContain('Search tenants');
    expect(html).toContain('value="acme"');
    expect(html).toContain('Lifecycle');
    expect(html).toContain('aria-label="Lifecycle"');
    expect(html).toContain('Updated date');
    expect(html).toContain('aria-label="Updated date range"');
    expect(html).toContain('Feb 1, 2026');
    expect(html).toContain('Feb 28, 2026');
    expect(html).toContain('Reset');
  });

  it('represents an open-ended end date instead of hiding active URL state', () => {
    const html = renderFilterBar('/tenants?updated_to=2026-02-28');

    expect(html).toContain('Feb 28, 2026');
    expect(html).toContain('Reset');
  });

  it('uses semantic date-range grouping and accessible date labels', () => {
    const html = renderFilterBar('/tenants?updated_from=2026-02-01');

    expect(html).toContain('<fieldset');
    expect(html).toContain('<legend');
    expect(html).toContain('aria-label="Updated date range"');
  });

  it('does not render reset chrome when managed URL filters are inactive', () => {
    const html = renderFilterBar('/tenants?unrelated=kept');

    expect(html).not.toContain('Reset');
    expect(html).toContain('type="search"');
  });

  it('can hide text search for list pages that only need discrete filters', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MerchantFilterBar filters={filters} search={false} />
      </MemoryRouter>,
    );

    expect(html).not.toContain('type="search"');
    expect(html).toContain('Lifecycle');
  });
});
