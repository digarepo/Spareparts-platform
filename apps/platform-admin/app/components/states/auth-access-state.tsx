import type { ReactNode } from 'react';

import { OperationalState } from './operational-state';

interface AuthAccessStateProps {
  title: string;
  description: string;
  detail?: string;
  action?: ReactNode;
  tone?: 'neutral' | 'warning' | 'error';
}

export function AuthAccessState({
  title,
  description,
  detail,
  action,
  tone = 'neutral',
}: AuthAccessStateProps) {
  return (
    <main className="min-h-dvh bg-background px-0 py-6 text-foreground">
      <OperationalState
        eyebrow="Platform access"
        title={title}
        description={description}
        detail={detail}
        action={action}
        tone={tone}
      />
    </main>
  );
}

export function AuthLoadingState() {
  return (
    <main
      className="min-h-dvh bg-background px-4 py-6 text-foreground sm:px-6 lg:px-8"
      aria-busy="true"
    >
      <section
        role="status"
        aria-live="polite"
        className="mx-auto flex min-h-[calc(100dvh-3rem)] w-full max-w-xl items-center justify-center"
      >
        <div className="w-full rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
          <div className="h-8 w-36 motion-safe:animate-pulse rounded-full bg-muted" />
          <div className="mt-6 space-y-3">
            <div className="h-9 w-3/4 motion-safe:animate-pulse rounded-lg bg-muted" />
            <div className="h-5 w-full motion-safe:animate-pulse rounded-lg bg-muted" />
            <div className="h-5 w-2/3 motion-safe:animate-pulse rounded-lg bg-muted" />
          </div>
          <span className="sr-only">Checking platform access</span>
        </div>
      </section>
    </main>
  );
}
