import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { MerchantBreadcrumbs } from './merchant-breadcrumbs';

describe('MerchantBreadcrumbs', () => {
  it('renders a semantic hierarchy with linked ancestors and a non-linked current page', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MerchantBreadcrumbs
          items={[
            { id: 'tenants', title: 'Tenants', href: '/tenants' },
            { id: 'tenant-detail', title: 'Tenant detail', current: true },
          ]}
        />
      </MemoryRouter>,
    );

    expect(html).toContain('<nav');
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('<ol');
    expect(html).toContain('href="/tenants"');
    expect(html).toContain('Tenants');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('Tenant detail');
    expect(html).toContain('aria-hidden="true"');
  });

  it('uses touch-sized mobile targets without inventing links for href-less items', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MerchantBreadcrumbs
          items={[
            { id: 'ancestor', title: 'Unresolved ancestor' },
            { id: 'current', title: 'Current page', current: true },
          ]}
        />
      </MemoryRouter>,
    );

    expect(html).toContain('min-h-11');
    expect(html).toContain('sm:min-h-0');
    expect(html).not.toContain('href="/tenants/:tenantId"');
    expect(html).not.toContain('Unresolved ancestor</a>');
  });
});
