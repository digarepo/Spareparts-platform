/**
 * Shared semantic table primitives for data-dense operational interfaces.
 *
 * Scope: provides composable shadcn-style table chrome only. Data processing,
 * pagination, filtering, sorting, and responsive policy belong to the consuming
 * data-table layer so applications retain control over operational behavior.
 */
import * as React from 'react';

import { cn } from '@spareparts/ui/lib/utils';

/**
 * Renders a semantic table inside a horizontal overflow container.
 *
 * The wrapper is intentionally part of the primitive so wide operational data
 * can scroll without compressing columns into unreadable values.
 *
 * @param props - Native table element props.
 * @returns A table inside a horizontal overflow container.
 */
function Table(props: React.ComponentProps<'table'>) {
  const { className, ...rest } = props;
  return (
    <div data-slot="table-container" className="relative w-full overflow-x-auto">
      <table
        data-slot="table"
        className={cn('w-full caption-bottom border-collapse text-sm', className)}
        {...rest}
      />
    </div>
  );
}

/**
 * Renders the table header section.
 *
 * @param props - Native table-header section props.
 * @returns A semantic table header section.
 */
function TableHeader(props: React.ComponentProps<'thead'>) {
  const { className, ...rest } = props;
  return <thead data-slot="table-header" className={cn('[&_tr]:border-b', className)} {...rest} />;
}

/**
 * Renders the table body section.
 *
 * @param props - Native table-body section props.
 * @returns A semantic table body section.
 */
function TableBody(props: React.ComponentProps<'tbody'>) {
  const { className, ...rest } = props;
  return (
    <tbody
      data-slot="table-body"
      className={cn('[&_tr:last-child]:border-0', className)}
      {...rest}
    />
  );
}

/**
 * Renders the table footer section.
 *
 * @param props - Native table-footer section props.
 * @returns A semantic table footer section.
 */
function TableFooter(props: React.ComponentProps<'tfoot'>) {
  const { className, ...rest } = props;
  return (
    <tfoot
      data-slot="table-footer"
      className={cn('border-t bg-muted/50 font-medium [&>tr]:last:border-b-0', className)}
      {...rest}
    />
  );
}

/**
 * Renders one semantic table row with consistent interactive state styling.
 *
 * @param props - Native table-row props.
 * @returns A semantic table row.
 */
function TableRow(props: React.ComponentProps<'tr'>) {
  const { className, ...rest } = props;
  return (
    <tr
      data-slot="table-row"
      className={cn(
        'border-b transition-colors hover:bg-muted/45 data-[state=selected]:bg-muted',
        className,
      )}
      {...rest}
    />
  );
}

/**
 * Renders one column header cell.
 *
 * @param props - Native table-header cell props.
 * @returns A semantic table header cell.
 */
function TableHead(props: React.ComponentProps<'th'>) {
  const { className, ...rest } = props;
  return (
    <th
      data-slot="table-head"
      className={cn(
        'h-10 px-3 text-left align-middle text-xs font-medium tracking-[0.01em] whitespace-nowrap text-muted-foreground',
        className,
      )}
      {...rest}
    />
  );
}

/**
 * Renders one data cell.
 *
 * @param props - Native table-data cell props.
 * @returns A semantic table data cell.
 */
function TableCell(props: React.ComponentProps<'td'>) {
  const { className, ...rest } = props;
  return (
    <td
      data-slot="table-cell"
      className={cn('px-3 py-2.5 align-middle whitespace-nowrap', className)}
      {...rest}
    />
  );
}

/**
 * Renders an accessible table caption.
 *
 * @param props - Native table-caption props.
 * @returns A semantic table caption.
 */
function TableCaption(props: React.ComponentProps<'caption'>) {
  const { className, ...rest } = props;
  return (
    <caption
      data-slot="table-caption"
      className={cn('mt-4 text-sm text-muted-foreground', className)}
      {...rest}
    />
  );
}

export { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow };
