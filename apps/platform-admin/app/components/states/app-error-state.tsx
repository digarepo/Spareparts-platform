import type { ReactNode } from 'react';
import {
  CloudOff,
  FileQuestion,
  LockKeyhole,
  OctagonAlert,
  ShieldX,
  TimerReset,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';

import { Button } from '@spareparts/ui/components/ui/button';

import {
  describeAdminError,
  type AdminErrorKind,
  type SafeAdminErrorView,
} from '@/lib/errors/error-view';
import { OperationalState, type OperationalStateTone } from './operational-state';

const iconByKind: Record<AdminErrorKind, LucideIcon> = {
  unauthenticated: LockKeyhole,
  forbidden: ShieldX,
  'not-found': FileQuestion,
  'rate-limited': TimerReset,
  network: CloudOff,
  contract: OctagonAlert,
  server: CloudOff,
  unknown: TriangleAlert,
};

const toneByKind: Record<AdminErrorKind, OperationalStateTone> = {
  unauthenticated: 'info',
  forbidden: 'warning',
  'not-found': 'neutral',
  'rate-limited': 'warning',
  network: 'error',
  contract: 'error',
  server: 'error',
  unknown: 'error',
};

function formatReference(view: SafeAdminErrorView): string | undefined {
  if (view.correlationId) return `Reference: ${view.correlationId}`;
  if (view.code) return `Error code: ${view.code}`;
  return undefined;
}

interface AppErrorStateProps {
  error?: unknown;
  title?: string;
  description?: string;
  detail?: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export function AppErrorState({
  error,
  title,
  description,
  detail,
  action,
  compact,
  className,
  onRetry,
  retryLabel = 'Try again',
}: AppErrorStateProps) {
  const view = describeAdminError(error);
  const Icon = iconByKind[view.kind];
  const retryAction =
    view.retryable && onRetry ? (
      <Button
        type="button"
        onClick={onRetry}
        className="min-h-11 sm:min-h-7 w-full px-4 whitespace-normal sm:w-auto"
      >
        {retryLabel}
      </Button>
    ) : null;

  return (
    <OperationalState
      icon={<Icon className="size-4" strokeWidth={2} aria-hidden="true" />}
      tone={toneByKind[view.kind]}
      title={title ?? view.title}
      description={description ?? view.description}
      detail={detail ?? formatReference(view)}
      action={action ?? retryAction}
      compact={compact}
      className={className}
    />
  );
}

export function UnauthenticatedState({
  action,
  compact,
}: {
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <OperationalState
      icon={<LockKeyhole className="size-4" aria-hidden="true" />}
      tone="info"
      title="Sign-in required"
      description="Authenticate with a platform staff account before administrative information can be shown."
      action={action}
      compact={compact}
    />
  );
}

export function ForbiddenState({
  requiredPermission,
  action,
  compact,
}: {
  requiredPermission?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <OperationalState
      icon={<ShieldX className="size-4" aria-hidden="true" />}
      tone="warning"
      title="Access not permitted"
      description="This identity does not have permission to view this administrative area. No protected information is shown."
      detail={requiredPermission ? `Required permission: ${requiredPermission}` : undefined}
      action={action}
      compact={compact}
    />
  );
}
