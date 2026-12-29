// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';

import type { TenantDashboardActivation } from '@spareparts/contracts/tenant';

import { ActivationChecklist } from './activation-checklist';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = '';
});

function activation(overrides: Partial<TenantDashboardActivation>): TenantDashboardActivation {
  return {
    complianceProfileComplete: false,
    activeComplianceDocumentCount: 0,
    productCount: 0,
    publishedProductCount: 0,
    setupComplete: false,
    ...overrides,
  };
}

function renderChecklist(state: TenantDashboardActivation) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => {
    root.render(
      <MemoryRouter>
        <ActivationChecklist activation={state} />
      </MemoryRouter>,
    );
  });

  return container;
}

describe('ActivationChecklist', () => {
  it('renders every activation step with real empty-state progress and no dismissal control', () => {
    const container = renderChecklist(activation({}));

    expect(container.textContent).toContain('Start selling on the storefront');
    expect(container.textContent).toContain('0 of 4 complete');
    expect(container.textContent).toContain('Complete compliance profile');
    expect(container.textContent).toContain('Upload license documents');
    expect(container.textContent).toContain('Create first product');
    expect(container.textContent).toContain('Publish to the storefront');
    expect(container.textContent).not.toContain('Dismiss');

    const hrefs = Array.from(container.querySelectorAll('a')).map((link) =>
      link.getAttribute('href'),
    );
    expect(hrefs).toEqual(['/settings/verification', '/settings/documents', '/products', '/products']);
  });

  it('derives completed states and the next publish action from server counts', () => {
    const container = renderChecklist(
      activation({
        complianceProfileComplete: true,
        activeComplianceDocumentCount: 2,
        productCount: 1,
        publishedProductCount: 0,
      }),
    );

    expect(container.textContent).toContain('3 of 4 complete');
    expect(container.textContent).toContain('2 active documents are available');
    expect(container.textContent).toContain('1 product exists in your catalog');
    expect(container.textContent).not.toContain('visible in the storefront');

    const links = Array.from(container.querySelectorAll('a'));
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('/products');
    expect(container.querySelector('a')?.textContent).toBe('Review products');
  });

  it('shows compact compliance notices instead of onboarding once products sell', () => {
    const container = renderChecklist(
      activation({
        complianceProfileComplete: false,
        activeComplianceDocumentCount: 0,
        productCount: 157,
        publishedProductCount: 153,
      }),
    );

    expect(container.textContent).toContain('Compliance needs attention');
    expect(container.textContent).toContain('2 remaining');
    expect(container.textContent).not.toContain('Start selling on the storefront');
    expect(container.textContent).not.toContain('Create first product');
    expect(container.textContent).not.toContain('Publish to the storefront');
    expect(container.textContent).toContain('Complete compliance profile');
    expect(container.textContent).toContain('Upload license documents');
  });

  it('renders nothing when server state proves setup is complete', () => {
    const container = renderChecklist(
      activation({
        complianceProfileComplete: true,
        activeComplianceDocumentCount: 1,
        productCount: 1,
        publishedProductCount: 1,
        setupComplete: true,
      }),
    );

    expect(container.children).toHaveLength(0);
  });
});
