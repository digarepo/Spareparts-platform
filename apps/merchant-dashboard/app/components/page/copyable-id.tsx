/**
 * Consistent rendering for internal identifiers (ULIDs, correlation IDs,
 * audit references) across the admin app.
 *
 * @remarks
 * Renders the full value in mono with a compact copy affordance that
 * confirms through the shared toaster and a brief check state. Long values
 * break across lines rather than overflowing their container.
 */
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';

import { cn } from '@spareparts/ui/lib/utils';

import { MerchantButton } from './merchant-button';

/**
 * Renders an internal identifier with an inline copy affordance.
 *
 * @param props - Component props.
 * @param props.value - The identifier displayed and copied.
 * @param props.label - Accessible noun for the copy action, for example "audit reference".
 * @param props.className - Optional additional classes.
 * @returns The identifier plus copy control.
 */
export function CopyableId({
  value,
  label,
  className,
}: {
  /** The identifier displayed and copied. */
  value: string;
  /** Accessible label for the copy action, for example "audit reference". */
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    void navigator.clipboard?.writeText(value);
    setCopied(true);
    toast.success(`${label} copied.`);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)}>
      <code className="min-w-0 break-all font-mono text-xs">{value}</code>
      <MerchantButton
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Copy ${label}`}
        onClick={copy}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </MerchantButton>
    </span>
  );
}
