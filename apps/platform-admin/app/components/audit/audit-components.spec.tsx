import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AuditAttribution } from './audit-attribution';
import { AuditOutcomeBadge } from './audit-outcome-badge';
import { AuditReferenceConfirmation } from './audit-reference-confirmation';

describe('audit attribution components', () => {
  it('renders actor, authority, timestamp, intent, outcome, and trace references consistently', () => {
    const html = renderToStaticMarkup(
      <AuditAttribution
        actorName="Amina Operator"
        actorId="staff_123"
        actorRole="Platform operator"
        actorScope="platform"
        timestamp="2026-11-28T12:34:56.000Z"
        intent="Update search synonym governance"
        outcome="partial_success"
        correlationId="corr-audit-1"
        requestId="req-audit-1"
      />,
    );

    expect(html).toContain('aria-label="Audit attribution"');
    expect(html).toContain('Amina Operator');
    expect(html).toContain('staff_123');
    expect(html).toContain('Platform operator');
    expect(html).toContain('platform');
    expect(html).toContain('dateTime="2026-11-28T12:34:56.000Z"');
    expect(html).toContain('28 Nov 2026, 15:34:56 EAT');
    expect(html).toContain('Update search synonym governance');
    expect(html).toContain('Partially completed');
    expect(html).toContain('corr-audit-1');
    expect(html).toContain('req-audit-1');
  });

  it('explicitly reports missing required attribution instead of guessing', () => {
    const html = renderToStaticMarkup(<AuditAttribution timestamp="invalid" />);

    expect(html).toContain('Actor not recorded');
    expect(html).toContain('Timestamp not recorded');
    expect(html).toContain('Not recorded');
    expect(html).not.toContain('System');
  });

  it('renders outcome meaning as text rather than color alone', () => {
    const html = renderToStaticMarkup(<AuditOutcomeBadge outcome="failed" />);

    expect(html).toContain('Failed');
    expect(html).toContain('data-variant="destructive"');
  });

  it('renders recorded governance-action references in a status confirmation', () => {
    const html = renderToStaticMarkup(
      <AuditReferenceConfirmation
        auditReference="audit_evt_123"
        correlationId="corr-governance-1"
        requestId="req-governance-1"
      />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('Recorded in audit log');
    expect(html).toContain('audit_evt_123');
    expect(html).toContain('corr-governance-1');
    expect(html).toContain('req-governance-1');
  });

  it('does not imply traceability when no audit reference is returned', () => {
    const html = renderToStaticMarkup(<AuditReferenceConfirmation />);

    expect(html).toContain('Audit reference unavailable');
    expect(html).toContain('Do not treat this action as traceable');
    expect(html).not.toContain('Recorded in audit log');
  });
});
