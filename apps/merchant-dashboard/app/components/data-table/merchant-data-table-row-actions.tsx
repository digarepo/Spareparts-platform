/**
 * Provides reusable row-action menus and action-column construction for admin data tables.
 *
 * @remarks
 * - **Scope:** merchant-dashboard presentation.
 * - **Authority:** route-owned action labels, availability, confirmation flows, and handlers.
 * - **Invariants:** row actions are explicit, keyboard-accessible, never fetched by the table, and destructive actions are only visual entry points to route-owned confirmation flows.
 */

import type { ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@spareparts/ui/components/ui/dropdown-menu';

import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantButton } from '@/components/page';

/** One route-owned action available for a row. */
export interface MerchantDataTableRowAction<TData extends object> {
  /** Stable action identifier used as the menu-item key. */
  id: string;
  /** Visible and accessible action label. */
  label: string;
  /** Optional icon rendered before the label. */
  icon?: ReactNode;
  /** Uses destructive visual treatment for high-risk actions. */
  destructive?: boolean;
  /** Static or row-dependent disabled state. */
  disabled?: boolean | ((row: TData) => boolean);
  /** Static or row-dependent visibility. */
  hidden?: boolean | ((row: TData) => boolean);
  /** Route-owned action callback. Confirmation and audit handling remain outside this primitive. */
  onSelect: (row: TData) => void;
}

/** Properties for a row-action overflow menu. */
export interface MerchantDataTableRowActionsProps<TData extends object> {
  /** Row object supplied by the route. */
  row: TData;
  /** Ordered actions available for the row. */
  actions: readonly MerchantDataTableRowAction<TData>[];
  /** Accessible trigger label. */
  triggerLabel?: string;
}

function evaluateRowFlag<TData extends object>(
  value: boolean | ((row: TData) => boolean) | undefined,
  row: TData,
): boolean {
  return typeof value === 'function' ? value(row) : Boolean(value);
}

/**
 * Renders a touch-aware accessible overflow menu for row-level actions.
 *
 * @template TData - Route-owned row object type.
 * @param props - Component props.
 * @param props.row - Row object supplied by the route.
 * @param props.actions - Ordered actions available for the row.
 * @param props.triggerLabel - Accessible trigger label.
 * @returns The row-action menu, or `null` when every action is hidden.
 */
export function MerchantDataTableRowActions<TData extends object>({
  row,
  actions,
  triggerLabel = 'Open row actions',
}: MerchantDataTableRowActionsProps<TData>) {
  const visibleActions = actions.filter((action) => !evaluateRowFlag(action.hidden, row));
  if (visibleActions.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <MerchantButton
          aria-label={triggerLabel}
          className="size-11 sm:size-8"
          size="icon"
          type="button"
          variant="ghost"
        >
          <MoreHorizontal aria-hidden="true" />
        </MerchantButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {visibleActions.map((action) => (
          <DropdownMenuItem
            className="min-h-11 sm:min-h-7"
            disabled={evaluateRowFlag(action.disabled, row)}
            key={action.id}
            onSelect={() => action.onSelect(row)}
            variant={action.destructive ? 'destructive' : 'default'}
          >
            {action.icon}
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Creates a standard non-sortable row-actions column bound to the admin table feature tree.
 *
 * @template TData - Route-owned row object type.
 * @param options - Column configuration.
 * @param options.actions - Ordered actions available for each row.
 * @param options.header - Visible column header.
 * @param options.triggerLabel - Accessible trigger label.
 * @returns A display column definition suitable for an admin table columns array.
 */
export function createMerchantDataTableRowActionsColumn<TData extends object>(options?: {
  actions?: readonly MerchantDataTableRowAction<TData>[];
  header?: string;
  triggerLabel?: string;
}) {
  const columnHelper = createMerchantDataTableColumnHelper<TData>();
  const actions = options?.actions ?? [];
  const header = options?.header ?? 'Actions';
  return columnHelper.display({
    id: 'actions',
    header,
    enableHiding: false,
    enableSorting: false,
    cell: ({ row }) => (
      <MerchantDataTableRowActions
        actions={actions}
        row={row.original}
        triggerLabel={options?.triggerLabel ?? `Open actions for this row`}
      />
    ),
    meta: {
      align: 'end',
      label: header,
      minWidth: '4.5rem',
      mobilePriority: 'secondary',
    },
  });
}
