import { isRouteErrorResponse } from 'react-router';

import { ApiError, ContractValidationError } from '../api/errors';

interface MerchantRouteLoadErrorShape {
  status?: number;
  code: string;
  correlationId?: string;
}

function isAdminRouteLoadError(error: unknown): error is MerchantRouteLoadErrorShape {
  if (!(error instanceof Error) || error.name !== 'MerchantRouteLoadError') return false;
  const candidate = error as Partial<MerchantRouteLoadErrorShape>;
  return typeof candidate.code === 'string';
}

export type MerchantErrorKind =
  | 'unauthenticated'
  | 'forbidden'
  | 'not-found'
  | 'rate-limited'
  | 'network'
  | 'contract'
  | 'server'
  | 'unknown';

export interface SafeAdminErrorView {
  kind: MerchantErrorKind;
  title: string;
  description: string;
  status?: number;
  code?: string;
  correlationId?: string;
  retryable: boolean;
}

const copyByKind: Record<MerchantErrorKind, Pick<SafeAdminErrorView, 'title' | 'description'>> = {
  unauthenticated: {
    title: 'Sign-in required',
    description:
      'Authenticate with a platform staff account before administrative information can be shown.',
  },
  forbidden: {
    title: 'Access not permitted',
    description:
      'This identity does not have permission to view this administrative area. No protected information is shown.',
  },
  'not-found': {
    title: 'Page not found',
    description: 'The requested administrative page or record does not exist.',
  },
  'rate-limited': {
    title: 'Requests temporarily limited',
    description: 'Too many requests were made in a short period. Wait a moment, then try again.',
  },
  network: {
    title: 'Platform API unavailable',
    description:
      'The administration service cannot be reached. Check connectivity, then try again.',
  },
  contract: {
    title: 'Data unavailable',
    description:
      'The service returned data in an unexpected format. Unverified information is not shown.',
  },
  server: {
    title: 'Service temporarily unavailable',
    description: 'The administration service is degraded. Try again shortly.',
  },
  unknown: {
    title: 'Unable to load content',
    description:
      'The request could not be completed safely. Try again, or contact platform operations with the reference.',
  },
};

function safeView(
  kind: MerchantErrorKind,
  init: Partial<Pick<SafeAdminErrorView, 'status' | 'code' | 'correlationId' | 'retryable'>> = {},
): SafeAdminErrorView {
  return {
    kind,
    ...copyByKind[kind],
    retryable: ['network', 'server', 'rate-limited', 'unknown'].includes(kind),
    ...init,
  };
}

function fromStatus(
  status: number | undefined,
  init: Partial<Pick<SafeAdminErrorView, 'code' | 'correlationId'>> = {},
): SafeAdminErrorView {
  if (status === 401) return safeView('unauthenticated', { status, ...init });
  if (status === 403) return safeView('forbidden', { status, ...init });
  if (status === 404) return safeView('not-found', { status, ...init });
  if (status === 429) return safeView('rate-limited', { status, ...init });
  if (typeof status === 'number' && status >= 500) return safeView('server', { status, ...init });
  return safeView('unknown', { status, ...init });
}

export function describeAdminError(error: unknown): SafeAdminErrorView {
  if (isAdminRouteLoadError(error)) {
    if (error.code === 'AUTH_TOKEN_MISSING') {
      return safeView('unauthenticated', {
        code: error.code,
        correlationId: error.correlationId,
      });
    }
    if (error.code === 'NETWORK_ERROR' || error.code === 'REQUEST_ABORTED') {
      return safeView('network', {
        code: error.code,
        correlationId: error.correlationId,
      });
    }
    if (error.code === 'CONTRACT_VALIDATION_FAILED') {
      return safeView('contract', {
        code: error.code,
        correlationId: error.correlationId,
      });
    }
    return fromStatus(error.status, {
      code: error.code,
      correlationId: error.correlationId,
    });
  }

  if (error instanceof ContractValidationError) {
    return safeView('contract', {
      code: 'CONTRACT_VALIDATION_FAILED',
      correlationId: error.correlationId,
    });
  }

  if (error instanceof ApiError) {
    if (error.code === 'AUTH_TOKEN_MISSING') {
      return safeView('unauthenticated', {
        status: error.status,
        code: error.code,
        correlationId: error.correlationId,
      });
    }
    if (error.code === 'NETWORK_ERROR' || error.code === 'REQUEST_ABORTED') {
      return safeView('network', {
        status: error.status,
        code: error.code,
        correlationId: error.correlationId,
      });
    }
    return fromStatus(error.status, {
      code: error.code,
      correlationId: error.correlationId,
    });
  }

  if (isRouteErrorResponse(error)) {
    return fromStatus(error.status, { code: error.statusText || undefined });
  }

  return safeView('unknown');
}
