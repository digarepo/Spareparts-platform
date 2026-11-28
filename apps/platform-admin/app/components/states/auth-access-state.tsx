import type { ReactNode } from 'react';

import { OperationalState } from './operational-state';

interface AuthAccessStateProps {
  title: string;
  description: string;
  detail?: string;
  action?: ReactNode;
  tone?: 'neutral' | 'warning' | 'error';
}

/**
 * Renders a compact platform-access state inside the application shell.
 *
 * @param props - Component props.
 * @param props.title - Safe state title.
 * @param props.description - Safe explanatory copy.
 * @param props.detail - Optional non-sensitive diagnostic reference.
 * @param props.action - Optional recovery action.
 * @param props.tone - Visual tone for the state.
 * @returns The access-state content without creating a nested main landmark.
 */
export function AuthAccessState({
  title,
  description,
  detail,
  action,
  tone = 'neutral',
}: AuthAccessStateProps) {
  return (
    <OperationalState
      eyebrow="Platform access"
      title={title}
      description={description}
      detail={detail}
      action={action}
      tone={tone}
    />
  );
}

/**
 * Renders a non-destructive loading placeholder while platform access is resolved.
 *
 * @returns The access-loading state content without creating a nested main landmark.
 */
export function AuthLoadingState() {
  return (
    <section
      role="status"
      aria-live="polite"
      className="flex min-h-[calc(100dvh-4rem)] w-full items-center justify-center px-4 py-6 sm:px-6 lg:px-8"
    >
      <div className="w-full max-w-xl rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
        <div className="h-8 w-36 motion-safe:animate-pulse rounded-full bg-muted" />
        <div className="mt-6 space-y-3">
          <div className="h-9 w-3/4 motion-safe:animate-pulse rounded-lg bg-muted" />
          <div className="h-5 w-full motion-safe:animate-pulse rounded-lg bg-muted" />
          <div className="h-5 w-2/3 motion-safe:animate-pulse rounded-lg bg-muted" />
        </div>
        <span className="sr-only">Checking platform access</span>
      </div>
    </section>
  );
}
