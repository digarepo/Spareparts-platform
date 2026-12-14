/**
 * Provides accessibly labelled sections for administrative page content.
 *
 * @remarks
 * - **Scope:** merchant-dashboard presentation.
 * - **Authority:** caller-supplied headings, actions, content, and operational banners.
 * - **Invariants:** sections remain presentation-only and expose headings correctly to assistive technology.
 */

import { useId, type ReactNode } from 'react';

import { cn } from '@spareparts/ui/lib/utils';

interface MerchantSectionProps {
  children: ReactNode;
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  banner?: ReactNode;
  id?: string;
  className?: string;
  contentClassName?: string;
}

/**
 * Renders an accessibly labelled section within an administrative page.
 *
 * @param props - Component props.
 * @param props.children - Content rendered inside the section.
 * @param props.title - Optional visible section heading.
 * @param props.description - Optional explanatory section description.
 * @param props.actions - Optional section-level actions.
 * @param props.banner - Optional section-level degraded-data or operational banner.
 * @param props.id - Optional stable heading identifier used as the section label.
 * @param props.className - Optional additional classes for the section element.
 * @param props.contentClassName - Optional additional classes for the content wrapper.
 * @returns A semantic section connected to its heading for assistive technology.
 *
 * @remarks
 * The section label is exposed through `aria-labelledby` whenever a title is provided.
 */
export function MerchantSection({
  children,
  title,
  description,
  actions,
  banner,
  id,
  className,
  contentClassName,
}: MerchantSectionProps) {
  const generatedHeadingId = useId();
  const headingId = id ?? generatedHeadingId;
  const hasHeader = Boolean(title || description || actions);

  return (
    <section
      aria-labelledby={title ? headingId : undefined}
      className={cn('flex flex-col gap-3 sm:gap-4', className)}
    >
      {hasHeader ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 max-w-3xl space-y-1.5">
            {title ? (
              <h2
                id={headingId}
                className="text-sm leading-6 font-semibold tracking-tight sm:text-base"
              >
                {title}
              </h2>
            ) : null}
            {description ? (
              <div className="text-xs leading-5 text-pretty text-muted-foreground">
                {description}
              </div>
            ) : null}
          </div>
          {actions ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2 [&_a]:min-h-11 sm:[&_a]:min-h-7 [&_button]:min-h-11 sm:[&_button]:min-h-7">
              {actions}
            </div>
          ) : null}
        </div>
      ) : null}
      {banner}
      <div className={cn('min-w-0', contentClassName)}>{children}</div>
    </section>
  );
}
