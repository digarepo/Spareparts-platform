import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { MerchantRoutePlaceholderPage } from './merchant-route-placeholder-page';
import { MerchantCard } from './merchant-card';
import { MerchantPage } from './merchant-page';
import { MerchantPageHeader } from './merchant-page-header';
import { MerchantSection } from './merchant-section';

describe('admin page primitives', () => {
  it('composes a mobile-first page container that fills the available desktop width', () => {
    const html = renderToStaticMarkup(
      <MerchantPage>
        <div>Page content</div>
      </MerchantPage>,
    );

    expect(html).toContain('data-slot="merchant-page"');
    expect(html).not.toContain('<main');
    expect(html).toContain('px-4');
    expect(html).toContain('sm:px-6');
    expect(html).toContain('lg:px-8');
    expect(html).toContain('max-w-none');
  });

  it('renders an accessible page header hierarchy and touch-aware action layout', () => {
    const html = renderToStaticMarkup(
      <MerchantPageHeader
        eyebrow="Platform administration"
        title="Tenants"
        description="Govern platform tenants."
        actions={<button type="button">Create tenant</button>}
      />,
    );

    expect(html).toContain('<h1');
    expect(html).toContain('Tenants');
    expect(html).toContain('Platform administration');
    expect(html).toContain('Govern platform tenants.');
    expect(html).toContain('[&amp;_button]:min-h-11');
    expect(html).toContain('sm:flex-row');
  });

  it('renders page-level degraded banners inside the standard page shell spacing', () => {
    const html = renderToStaticMarkup(
      <MerchantPage banner={<div>Page degraded banner</div>}>
        <div>Page content</div>
      </MerchantPage>,
    );

    expect(html).toContain('Page degraded banner');
    expect(html.indexOf('Page degraded banner')).toBeLessThan(html.indexOf('Page content'));
    expect(html).not.toContain('<main');
  });

  it('renders section-level degraded banners after the section header and before content', () => {
    const html = renderToStaticMarkup(
      <MerchantSection title="Governance" banner={<div>Section degraded banner</div>}>
        <div>Section content</div>
      </MerchantSection>,
    );

    expect(html).toContain('Section degraded banner');
    expect(html.indexOf('Governance')).toBeLessThan(html.indexOf('Section degraded banner'));
    expect(html.indexOf('Section degraded banner')).toBeLessThan(html.indexOf('Section content'));
  });

  it('connects section headings for assistive technology', () => {
    const html = renderToStaticMarkup(
      <MerchantSection title="Governance" description="Explicit controls">
        <div>Section content</div>
      </MerchantSection>,
    );

    expect(html).toContain('<section');
    expect(html).toContain('aria-labelledby');
    expect(html).toContain('<h2');
    expect(html).toContain('Governance');
    expect(html).toContain('Section content');
  });

  it('renders card hierarchy, footer metadata, and touch-aware actions', () => {
    const html = renderToStaticMarkup(
      <MerchantCard
        title="Audit readiness"
        description="Traceable operational action"
        action={<button type="button">Review</button>}
        footer="Reference available after completion"
      >
        Card detail
      </MerchantCard>,
    );

    expect(html).toContain('<h3');
    expect(html).toContain('Audit readiness');
    expect(html).toContain('Traceable operational action');
    expect(html).toContain('Card detail');
    expect(html).toContain('Reference available after completion');
    expect(html).toContain('[&amp;_button]:min-h-11');
  });

  it('uses the primitives in guarded route placeholders without implying live operational status', () => {
    const html = renderToStaticMarkup(<MerchantRoutePlaceholderPage routeId="tenants" />);

    expect(html).toContain('Tenants');
    expect(html).toContain('Route boundary established');
    expect(html).toContain('Protected administrative area');
    expect(html).toContain('Route guarded');
    expect(html).toContain('Implementation pending');
    expect(html).toContain('Required permission: view:tenants');
    expect(html).toContain('Last refreshed');
    expect(html).toContain('Not available');
    expect(html).not.toContain('live platform health');
  });

  it('renders inventory-backed breadcrumbs on detail placeholders without exposing record identifiers', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <MerchantRoutePlaceholderPage routeId="tenant-detail" />
      </MemoryRouter>,
    );

    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('href="/tenants"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('Tenant detail');
    expect(html).not.toContain('tenant_123');
  });
});
