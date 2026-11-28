import type { ReactNode } from 'react';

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
  const markerClass =
    tone === 'error'
      ? 'bg-destructive/15 text-destructive border-destructive/25'
      : tone === 'warning'
        ? 'bg-amber-500/10 text-amber-700 border-amber-500/25 dark:text-amber-300'
        : 'bg-muted text-muted-foreground border-border';

  return (
    <main className="min-h-dvh bg-background px-4 py-6 text-foreground sm:px-6 lg:px-8">
      <section
        className="mx-auto flex min-h-[calc(100dvh-3rem)] w-full max-w-xl items-center justify-center"
        aria-labelledby="auth-state-title"
      >
        <div className="w-full rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-8">
          <div
            className={`mb-5 inline-flex rounded-full border px-3 py-1 text-sm font-medium ${markerClass}`}
          >
            Platform access
          </div>
          <div className="space-y-3">
            <h1 id="auth-state-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">
              {title}
            </h1>
            <p className="text-base leading-7 text-muted-foreground">{description}</p>
            {detail ? (
              <p className="rounded-lg bg-muted px-3 py-2 font-mono text-sm break-all text-muted-foreground">
                {detail}
              </p>
            ) : null}
          </div>
          {action ? <div className="mt-6 flex flex-col gap-3 sm:flex-row">{action}</div> : null}
        </div>
      </section>
    </main>
  );
}

export function AuthLoadingState() {
  return (
    <main
      className="min-h-dvh bg-background px-4 py-6 text-foreground sm:px-6 lg:px-8"
      aria-busy="true"
    >
      <section className="mx-auto flex min-h-[calc(100dvh-3rem)] w-full max-w-xl items-center justify-center">
        <div className="w-full rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-8">
          <div className="h-8 w-36 animate-pulse rounded-full bg-muted" />
          <div className="mt-6 space-y-3">
            <div className="h-9 w-3/4 animate-pulse rounded-lg bg-muted" />
            <div className="h-5 w-full animate-pulse rounded-lg bg-muted" />
            <div className="h-5 w-2/3 animate-pulse rounded-lg bg-muted" />
          </div>
          <span className="sr-only">Checking platform access</span>
        </div>
      </section>
    </main>
  );
}
