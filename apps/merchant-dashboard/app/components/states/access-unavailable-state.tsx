/**
 * Access verification failure recovery state.
 *
 * @remarks
 * - **Scope:** merchant access verification failure surfaces.
 * - **Authority:** authorization remains fail-closed; nothing about the
 *   recovery presentation weakens the decision boundary.
 * - **Invariants:** the merchant reads a concise recovery path first;
 *   technical support information sits behind progressive disclosure with a
 *   copyable reference and an accessible fallback when the clipboard is
 *   unavailable; the cause of failure is never misrepresented.
 */

import { useState } from 'react';

import { Copy, CopyCheck } from 'lucide-react';

import { MerchantButton } from '../page/merchant-button';
import { OperationalState } from './operational-state';

export interface AccessUnavailableStateProps {
  /** Correlation reference for support, when the service provided one. */
  correlationId?: string;
  /** Diagnostic reason when no correlation reference exists. */
  reason?: string;
  /** Retries access verification. */
  onRetry: () => void;
}

function SupportDetails({ reference }: { reference: string }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  }

  return (
    <details className="mt-3 w-full rounded-xl border border-border bg-card px-4">
      <summary className="min-h-11 cursor-pointer list-none py-3 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        View support details
      </summary>
      <div className="border-t border-border py-3">
        <p className="text-xs text-muted-foreground">
          If the problem continues, give this reference to support:
        </p>
        <div className="mt-2 flex items-start gap-2">
          <code className="flex-1 break-all rounded bg-muted px-2 py-1.5 font-mono text-xs">
            {reference}
          </code>
          <button
            type="button"
            onClick={() => void copyReference()}
            aria-label="Copy support reference"
            className="flex size-11 flex-none items-center justify-center rounded-lg border border-border bg-card outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
          >
            {copyState === 'copied' ? (
              <CopyCheck aria-hidden="true" className="size-4" />
            ) : (
              <Copy aria-hidden="true" className="size-4" />
            )}
          </button>
        </div>
        <div aria-live="polite" className="mt-1.5 min-h-4 text-xs text-muted-foreground">
          {copyState === 'copied' ? 'Reference copied.' : null}
          {copyState === 'failed'
            ? 'Copying is unavailable in this browser. Select the reference text and copy it manually.'
            : null}
        </div>
      </div>
    </details>
  );
}

/**
 * Renders the concise access-failure recovery experience.
 *
 * @param props - Component props.
 * @returns The recovery state composition with progressive support details.
 */
export function AccessUnavailableState({
  correlationId,
  reason,
  onRetry,
}: AccessUnavailableStateProps) {
  const reference = correlationId ?? reason;

  return (
    <div className="flex min-h-[calc(100dvh-3rem)] w-full flex-col items-center justify-center px-4 py-5 sm:px-6 lg:px-8">
      <div className="w-full max-w-xl">
        <OperationalState
          tone="error"
          compact
          title="We couldn't open your store."
          description="Please try again in a moment. Your store information stays hidden until access can be verified safely."
          action={
            <MerchantButton
              type="button"
              onClick={onRetry}
              className="min-h-11 sm:min-h-7 w-full px-4 whitespace-normal sm:w-auto"
            >
              Try again
            </MerchantButton>
          }
        />
        {reference ? <SupportDetails reference={reference} /> : null}
      </div>
    </div>
  );
}
