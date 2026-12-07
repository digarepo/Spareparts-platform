/**
 * Provides clearly labeled synthetic data-table examples for local development review.
 *
 * @remarks
 * - **Scope:** merchant-dashboard development preview only.
 * - **Authority:** static non-sensitive fixture rows owned by this module.
 * - **Invariants:** examples are explicitly synthetic, never fetched, and never presented as live operational records.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import { Badge } from '@spareparts/ui/components/ui/badge';

import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantFilterBar } from '../filter-bar/merchant-filter-bar';
import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../governance/governance-action-dialog';
import { MerchantDataTable } from './merchant-data-table';
import {
  createMerchantDataTableRowActionsColumn,
  type MerchantDataTableRowAction,
} from './merchant-data-table-row-actions';

/** Data-table preview domains supported by the current placeholder routes. */
export type MerchantDataTablePreviewVariant = 'tenants' | 'staff' | 'audit';

interface PreviewRow {
  name: string;
  state: string;
  owner: string;
  updatedAt: string;
  risk: string;
}

const copyByVariant: Record<
  MerchantDataTablePreviewVariant,
  {
    caption: string;
    primary: string;
    state: string;
    searchPlaceholder: string;
    searchLabel: string;
    emptyState: string;
    rows: PreviewRow[];
  }
> = {
  tenants: {
    caption: 'Synthetic tenant records for table review',
    primary: 'Tenant',
    state: 'Lifecycle',
    searchPlaceholder: 'Filter synthetic tenants',
    searchLabel: 'Search tenants',
    emptyState: 'No synthetic tenants match the current filter.',
    rows: [
      ['Example Tenant Alpha', 'Active', 'Growth market', '2026-02-02 08:30 UTC', 'Low'],
      ['Example Tenant Beta', 'Review', 'Enterprise pilot', '2026-02-02 07:45 UTC', 'Medium'],
      ['Example Tenant Gamma', 'Suspended', 'Legacy migration', '2026-02-01 22:10 UTC', 'High'],
      ['Example Tenant Delta', 'Active', 'Retail expansion', '2026-02-01 19:20 UTC', 'Low'],
      [
        'Example Tenant Epsilon',
        'Restricted',
        'Collections review',
        '2026-02-01 16:05 UTC',
        'High',
      ],
      ['Example Tenant Zeta', 'Active', 'Regional partner', '2026-02-01 14:00 UTC', 'Medium'],
      ['Example Tenant Eta', 'Pending', 'New onboarding', '2026-01-31 18:12 UTC', 'Low'],
      ['Example Tenant Theta', 'Active', 'Service network', '2026-01-31 12:44 UTC', 'Low'],
      ['Example Tenant Iota', 'Review', 'Policy exception', '2026-01-30 20:19 UTC', 'Medium'],
      ['Example Tenant Kappa', 'Active', 'Fleet operator', '2026-01-30 09:32 UTC', 'Low'],
      ['Example Tenant Lambda', 'Restricted', 'Verification hold', '2026-01-29 17:28 UTC', 'High'],
      ['Example Tenant Mu', 'Active', 'Wholesale channel', '2026-01-29 11:05 UTC', 'Medium'],
    ].map(([name = '', state = '', owner = '', updatedAt = '', risk = '']) => ({
      name,
      state,
      owner,
      updatedAt,
      risk,
    })),
  },
  staff: {
    caption: 'Synthetic store staff records for table review',
    primary: 'Staff member',
    state: 'Access state',
    searchPlaceholder: 'Filter synthetic staff',
    searchLabel: 'Search staff',
    emptyState: 'No synthetic staff records match the current filter.',
    rows: [
      [
        'Example Admin One',
        'Active',
        'Platform operations',
        '2026-02-02 08:30 UTC',
        'MFA enrolled',
      ],
      [
        'Example Admin Two',
        'Invitation pending',
        'Tenant governance',
        '2026-02-02 07:45 UTC',
        'MFA pending',
      ],
      [
        'Example Admin Three',
        'Suspended',
        'Payments oversight',
        '2026-02-01 22:10 UTC',
        'Access revoked',
      ],
      ['Example Admin Four', 'Active', 'Security review', '2026-02-01 19:20 UTC', 'MFA enrolled'],
      [
        'Example Admin Five',
        'Restricted',
        'Audit operations',
        '2026-02-01 16:05 UTC',
        'Reset required',
      ],
      [
        'Example Admin Six',
        'Active',
        'Platform operations',
        '2026-02-01 14:00 UTC',
        'MFA enrolled',
      ],
    ].map(([name = '', state = '', owner = '', updatedAt = '', risk = '']) => ({
      name,
      state,
      owner,
      updatedAt,
      risk,
    })),
  },
  audit: {
    caption: 'Synthetic audit events for table review',
    primary: 'Event',
    state: 'Outcome',
    searchPlaceholder: 'Filter synthetic audit events',
    searchLabel: 'Search audit events',
    emptyState: 'No synthetic audit events match the current filter.',
    rows: [
      [
        'tenant.suspend.requested',
        'Succeeded',
        'Platform operations',
        '2026-02-02 08:30 UTC',
        'corr_dev_001',
      ],
      ['staff.role.updated', 'Denied', 'Security review', '2026-02-02 07:45 UTC', 'corr_dev_002'],
      [
        'policy.readonly.override',
        'Succeeded',
        'Platform operations',
        '2026-02-01 22:10 UTC',
        'corr_dev_003',
      ],
      [
        'payments.drilldown.viewed',
        'Succeeded',
        'Payments oversight',
        '2026-02-01 19:20 UTC',
        'corr_dev_004',
      ],
      [
        'search.reindex.requested',
        'Partial',
        'Search governance',
        '2026-02-01 16:05 UTC',
        'corr_dev_005',
      ],
      ['staff.mfa.reset', 'Succeeded', 'Security review', '2026-02-01 14:00 UTC', 'corr_dev_006'],
    ].map(([name = '', state = '', owner = '', updatedAt = '', risk = '']) => ({
      name,
      state,
      owner,
      updatedAt,
      risk,
    })),
  },
};

const columnHelper = createMerchantDataTableColumnHelper<PreviewRow>();

/**
 * Renders a development-only table populated with explicit synthetic records.
 *
 * @param props - Component props.
 * @param props.variant - Operational table domain represented by the fixture copy.
 * @returns A responsive synthetic table example for local visual and interaction review.
 */
export function MerchantDataTablePreview({
  variant,
}: {
  variant: MerchantDataTablePreviewVariant;
}) {
  const copy = copyByVariant[variant];
  const [governanceRow, setGovernanceRow] = useState<PreviewRow | null>(null);
  const [governanceOutcome, setGovernanceOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [governanceSubmitting, setGovernanceSubmitting] = useState(false);
  const governanceTimeoutRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (governanceTimeoutRef.current !== null) window.clearTimeout(governanceTimeoutRef.current);
    },
    [],
  );
  const previewRowActions = useMemo<readonly MerchantDataTableRowAction<PreviewRow>[]>(
    () => [
      {
        id: 'review',
        label: 'Review record',
        onSelect: () => undefined,
      },
      {
        id: 'copy-reference',
        label: 'Copy row reference',
        disabled: (row) => !row.risk,
        onSelect: () => undefined,
      },
      {
        id: 'flag-review',
        label: 'Flag for review',
        destructive: true,
        disabled: (row) => row.state === 'Suspended',
        onSelect: (row) => {
          setGovernanceRow(row);
          setGovernanceOutcome(null);
        },
      },
    ],
    [],
  );
  const [searchParams] = useSearchParams();
  const query = (searchParams.get('q') ?? '').trim().toLowerCase();
  const stateFilter = searchParams.get('state') ?? '';
  const updatedFrom = searchParams.get('updated_from') ?? '';
  const updatedTo = searchParams.get('updated_to') ?? '';
  const stateOptions = useMemo(
    () =>
      Array.from(new Set(copy.rows.map((row) => row.state))).map((state) => ({
        label: state,
        value: state,
      })),
    [copy.rows],
  );
  const filteredRows = useMemo(
    () =>
      copy.rows.filter((row) => {
        const rowDate = row.updatedAt.slice(0, 10);
        const matchesQuery =
          !query ||
          [row.name, row.state, row.owner, row.updatedAt, row.risk].some((value) =>
            value.toLowerCase().includes(query),
          );
        return (
          matchesQuery &&
          (!stateFilter || row.state === stateFilter) &&
          (!updatedFrom || rowDate >= updatedFrom) &&
          (!updatedTo || rowDate <= updatedTo)
        );
      }),
    [copy.rows, query, stateFilter, updatedFrom, updatedTo],
  );
  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor('name', {
          header: copy.primary,
          meta: { label: copy.primary, mobilePriority: 'primary', minWidth: '14rem' },
        }),
        columnHelper.accessor('state', {
          header: copy.state,
          meta: { label: copy.state, mobilePriority: 'secondary', minWidth: '10rem' },
        }),
        columnHelper.accessor('owner', {
          header: variant === 'audit' ? 'Actor area' : 'Ownership',
          meta: {
            label: variant === 'audit' ? 'Actor area' : 'Ownership',
            mobilePriority: 'secondary',
            minWidth: '12rem',
          },
        }),
        columnHelper.accessor('updatedAt', {
          header: variant === 'audit' ? 'Recorded' : 'Updated',
          meta: {
            label: variant === 'audit' ? 'Recorded' : 'Updated',
            mobilePriority: 'secondary',
            minWidth: '12rem',
          },
        }),
        columnHelper.accessor('risk', {
          header: variant === 'audit' ? 'Correlation' : 'Risk signal',
          meta: {
            label: variant === 'audit' ? 'Correlation' : 'Risk signal',
            mobilePriority: 'hidden',
            minWidth: '11rem',
          },
        }),
        createMerchantDataTableRowActionsColumn<PreviewRow>({
          actions: previewRowActions,
          triggerLabel: 'Open actions for synthetic row',
        }),
      ]),
    [copy, previewRowActions, variant],
  );

  return (
    <div className="space-y-3">
      <MerchantFilterBar
        filters={[
          {
            type: 'select',
            key: 'state',
            label: copy.state,
            allLabel: `All ${copy.state.toLowerCase()} values`,
            options: stateOptions,
          },
          { type: 'date-range', key: 'updated', label: 'Updated date' },
        ]}
        search={{ key: 'q', label: copy.searchLabel, placeholder: copy.searchPlaceholder }}
      />
      <MerchantDataTable
        caption={copy.caption}
        columns={columns}
        data={filteredRows}
        density="compact"
        emptyState={copy.emptyState}
        mobileLayout="cards"
        pagination={{ pageSize: 5, pageSizeOptions: [5, 10, 20] }}
        search={false}
        stickyFirstColumn
        toolbar={<Badge variant="secondary">Synthetic development fixture</Badge>}
      />
      <GovernanceActionDialog
        actionLabel="Flag for review"
        description="This development-only example demonstrates the required confirmation pattern for a high-risk platform action. It never affects live tenants, staff, or audit records."
        destructive
        isSubmitting={governanceSubmitting}
        onConfirm={() => {
          if (governanceTimeoutRef.current !== null) {
            window.clearTimeout(governanceTimeoutRef.current);
          }
          setGovernanceSubmitting(true);
          governanceTimeoutRef.current = window.setTimeout(() => {
            governanceTimeoutRef.current = null;
            setGovernanceSubmitting(false);
            setGovernanceOutcome({
              status: 'success',
              title: 'Synthetic flag recorded',
              description:
                'The confirmation and outcome presentation completed for this development fixture only.',
              auditReference: 'audit_dev_preview_001',
              correlationId: 'corr_dev_governance_preview',
              requestId: 'req_dev_governance_preview',
            });
          }, 700);
        }}
        onOpenChange={(open) => {
          if (!open) {
            if (governanceTimeoutRef.current !== null) {
              window.clearTimeout(governanceTimeoutRef.current);
              governanceTimeoutRef.current = null;
            }
            setGovernanceRow(null);
            setGovernanceOutcome(null);
            setGovernanceSubmitting(false);
          }
        }}
        open={governanceRow !== null}
        outcome={governanceOutcome}
        pendingLabel="Flagging…"
        requiredPermission="preview:flag-record"
        scopeItems={
          governanceRow
            ? [
                { label: copy.primary, value: governanceRow.name, mono: true },
                { label: 'Current state', value: governanceRow.state },
                { label: 'Operational scope', value: governanceRow.owner },
                { label: 'Resulting state', value: 'Flagged for platform review' },
                { label: 'Preview boundary', value: 'Synthetic only; no live effect' },
              ]
            : []
        }
        title="Flag record for review"
        typedConfirmation={{
          expectedText: 'FLAG FOR REVIEW',
          description:
            'Typed confirmation is required because this pattern is intended for high-risk governance actions.',
        }}
      />
    </div>
  );
}
