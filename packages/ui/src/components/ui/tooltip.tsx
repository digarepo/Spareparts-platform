'use client';

/**
 * Provides composable tooltip primitives for contextual control labels.
 *
 * @remarks
 * - **Scope:** shared UI presentation.
 * - **Authority:** Radix Tooltip interaction semantics and host application theme tokens.
 * - **Invariants:** tooltips remain portaled, keyboard/focus accessible, and visually subordinate to primary content.
 */

import * as React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';

import { cn } from '@spareparts/ui/lib/utils';

/**
 * Provides tooltip behavior and shared configuration for composed tooltip instances.
 *
 * @param props - Radix tooltip provider props.
 * @param props.delayDuration - Tooltip opening and closing delay in milliseconds.
 * @returns The configured tooltip provider.
 */
function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  );
}

/**
 * Creates a tooltip state boundary.
 *
 * @param props - Radix tooltip root props.
 * @returns The tooltip root primitive.
 */
function Tooltip({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

/**
 * Renders the interactive element that controls tooltip visibility.
 *
 * @param props - Radix tooltip trigger props.
 * @returns The tooltip trigger primitive.
 */
function TooltipTrigger({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

/**
 * Renders tooltip content in the shared visual style.
 *
 * @param props - Radix tooltip content props.
 * @param props.className - Optional additional classes.
 * @param props.sideOffset - Optional offset from the trigger.
 * @param props.children - Tooltip content.
 * @returns Portaled tooltip content with an arrow.
 */
function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          'z-50 w-fit origin-(--radix-tooltip-content-transform-origin) animate-in rounded-md bg-foreground px-3 py-1.5 text-xs text-balance text-background fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          className,
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
