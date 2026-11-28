import { AppErrorState } from './app-error-state';

export function AdminRouteErrorBoundary({ error }: { error: unknown }) {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <AppErrorState error={error} onRetry={() => window.location.reload()} />
    </main>
  );
}
