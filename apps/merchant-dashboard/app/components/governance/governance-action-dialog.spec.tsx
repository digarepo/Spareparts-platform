import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  GovernanceActionOutcomeNotice,
  GovernanceActionScope,
  GovernanceTypedConfirmationInput,
} from './governance-action-dialog';

describe('governance action confirmation primitives', () => {
  it('renders explicit scope-of-effect and exact required permission', () => {
    const html = renderToStaticMarkup(
      <GovernanceActionScope
        items={[
          { label: 'Tenant', value: 'tenant_123', mono: true },
          { label: 'Resulting status', value: 'Suspended' },
        ]}
        requiredPermission="govern:tenants"
      />,
    );

    expect(html).toContain('aria-label="Scope of effect"');
    expect(html).toContain('Scope of effect');
    expect(html).toContain('Requires catalog management access.');
    expect(html).toContain('govern:tenants');
    expect(html).toContain('tenant_123');
    expect(html).toContain('font-mono');
    expect(html).toContain('Resulting status');
    expect(html).toContain('Suspended');
  });

  it('renders successful outcomes as clear status with audit references', () => {
    const html = renderToStaticMarkup(
      <GovernanceActionOutcomeNotice
        outcome={{
          status: 'success',
          title: 'Tenant suspended',
          description: 'The tenant governance state was updated.',
          auditReference: 'audit_evt_123',
          correlationId: 'corr_123',
          requestId: 'req_123',
        }}
      />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('Tenant suspended');
    expect(html).toContain('audit_evt_123');
    expect(html).toContain('corr_123');
    expect(html).toContain('req_123');
    expect(html).not.toContain('No audit, correlation, or request reference');
  });

  it('renders failure as an alert without implying traceability when references are absent', () => {
    const html = renderToStaticMarkup(
      <GovernanceActionOutcomeNotice
        outcome={{ status: 'error', title: 'Tenant suspension failed' }}
      />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('Tenant suspension failed');
    expect(html).toContain('No further effect should be assumed');
    expect(html).toContain('No audit, correlation, or request reference was returned');
  });

  it('renders the exact typed-confirmation expectation in an accessible input', () => {
    const html = renderToStaticMarkup(
      <GovernanceTypedConfirmationInput
        config={{
          expectedText: 'SUSPEND TENANT',
          description: 'This action can interrupt customer access.',
        }}
        value="SUSPEND"
        onChange={() => undefined}
      />,
    );

    expect(html).toContain('data-slot="governance-typed-confirmation"');
    expect(html).toContain('SUSPEND TENANT');
    expect(html).toContain('This action can interrupt customer access.');
    expect(html).toContain('value="SUSPEND"');
    expect(html).toContain('aria-describedby=');
    expect(html).toContain('autoComplete="off"');
  });
});
