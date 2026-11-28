'use client';

/**
 * Provides the composable shadcn breadcrumb primitive family.
 *
 * @remarks
 * - **Scope:** navigation presentation.
 * - **Authority:** shadcn/ui breadcrumb composition and host application theme tokens.
 * - **Invariants:** breadcrumb hierarchy remains semantic, the current page is exposed through `aria-current`, and separators are presentational only.
 */

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { ChevronRight, MoreHorizontal } from 'lucide-react';

import { cn } from '@spareparts/ui/lib/utils';

/**
 * Renders the semantic breadcrumb navigation landmark.
 *
 * @param props - Native navigation-element props.
 * @returns A breadcrumb navigation element with an accessible default label.
 */
function Breadcrumb({ ...props }: React.ComponentProps<'nav'>) {
  return <nav aria-label="Breadcrumb" data-slot="breadcrumb" {...props} />;
}

/**
 * Renders the ordered breadcrumb item list.
 *
 * @param props - Native ordered-list props.
 * @param props.className - Optional additional list classes.
 * @returns The breadcrumb ordered list.
 */
function BreadcrumbList({ className, ...props }: React.ComponentProps<'ol'>) {
  return (
    <ol
      data-slot="breadcrumb-list"
      className={cn(
        'flex flex-wrap items-center gap-1.5 text-sm break-words text-muted-foreground sm:gap-2.5',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Renders one item position within the breadcrumb hierarchy.
 *
 * @param props - Native list-item props.
 * @param props.className - Optional additional item classes.
 * @returns The breadcrumb list item.
 */
function BreadcrumbItem({ className, ...props }: React.ComponentProps<'li'>) {
  return (
    <li
      data-slot="breadcrumb-item"
      className={cn('inline-flex items-center gap-1.5', className)}
      {...props}
    />
  );
}

/**
 * Renders a navigable breadcrumb ancestor link.
 *
 * @param props - Anchor props plus optional Radix-style child composition.
 * @param props.asChild - Whether to compose the child element rather than render an anchor.
 * @param props.className - Optional additional link classes.
 * @returns The breadcrumb ancestor link.
 *
 * @remarks
 * Links receive a touch-sized target below the small breakpoint while retaining the compact
 * desktop density expected from breadcrumb navigation.
 */
function BreadcrumbLink({
  asChild,
  className,
  ...props
}: React.ComponentProps<'a'> & {
  asChild?: boolean;
}) {
  const Comp = asChild ? Slot : 'a';

  return (
    <Comp
      data-slot="breadcrumb-link"
      className={cn(
        'inline-flex min-h-11 items-center rounded-sm transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:min-h-0',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Renders the non-navigable current breadcrumb page.
 *
 * @param props - Native span props.
 * @param props.className - Optional additional page classes.
 * @returns The current breadcrumb page label.
 */
function BreadcrumbPage({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="breadcrumb-page"
      role="link"
      aria-disabled="true"
      aria-current="page"
      className={cn(
        'inline-flex min-h-11 items-center font-normal text-foreground sm:min-h-0',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Renders a presentational separator between adjacent breadcrumb items.
 *
 * @param props - Native list-item props.
 * @param props.children - Optional custom separator content.
 * @param props.className - Optional additional separator classes.
 * @returns The presentational breadcrumb separator.
 */
function BreadcrumbSeparator({ children, className, ...props }: React.ComponentProps<'li'>) {
  return (
    <li
      data-slot="breadcrumb-separator"
      role="presentation"
      aria-hidden="true"
      className={cn('[&>svg]:size-3.5', className)}
      {...props}
    >
      {children ?? <ChevronRight />}
    </li>
  );
}

/**
 * Renders an ellipsis control for collapsed intermediate breadcrumb items.
 *
 * @param props - Native span props.
 * @param props.className - Optional additional classes.
 * @returns The breadcrumb ellipsis affordance.
 */
function BreadcrumbEllipsis({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="breadcrumb-ellipsis"
      role="presentation"
      aria-hidden="true"
      className={cn('flex size-9 items-center justify-center', className)}
      {...props}
    >
      <MoreHorizontal className="size-4" />
      <span className="sr-only">More</span>
    </span>
  );
}

export {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
  BreadcrumbEllipsis,
};
