'use client';

import * as React from 'react';
import { cn } from '@spareparts/ui/lib/utils';
import { controlTextStyles, placeholderStyles } from '../../lib/form-styles';
import { useUIStyle } from '@spareparts/ui/providers/ui-config-provider';

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<'textarea'>>(
  ({ className, ...props }, ref) => {
    const { dna } = useUIStyle();

    return (
      <textarea
        ref={ref}
        data-slot="textarea"
        className={cn(
          'flex min-h-16 w-full transition-[color,box-shadow] outline-none',

          'field-sizing-content',

          'border border-input dark:bg-input/30',
          controlTextStyles,
          placeholderStyles,

          'focus-visible:border-ring focus-visible:ring-ring',
          'disabled:cursor-not-allowed disabled:opacity-50',

          'aria-invalid:border-destructive aria-invalid:ring-destructive/20',
          'dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40',

          dna.radius,
          dna.textarea,

          className,
        )}
        {...props}
      />
    );
  },
);
Textarea.displayName = 'Textarea';

export { Textarea };
