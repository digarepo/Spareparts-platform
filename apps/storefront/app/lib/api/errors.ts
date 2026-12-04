/**
 * Normalized API error shape for the storefront boundary.
 *
 * @remarks
 * - Every API failure surfaces a support-friendly correlation reference.
 * - UI code branches on `status`/`code`, never on raw response bodies.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly correlationId?: string;
  readonly details?: unknown;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    correlationId?: string;
    details?: unknown;
  }) {
    super(init.message);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.correlationId = init.correlationId;
    this.details = init.details;
  }

  get isUnauthorized() {
    return this.status === 401;
  }
  get isForbidden() {
    return this.status === 403;
  }
  get isNotFound() {
    return this.status === 404;
  }
  get isRateLimited() {
    return this.status === 429;
  }
  get isServerError() {
    return this.status >= 500;
  }
}

export class ContractValidationError extends Error {
  readonly correlationId?: string;

  constructor(message: string, correlationId?: string) {
    super(message);
    this.name = 'ContractValidationError';
    this.correlationId = correlationId;
  }
}

/**
 * Converts an unknown failure into an ApiError with a stable shape.
 */
export function normalizeApiError(
  error: unknown,
  fallbackMessage = 'Something went wrong',
  correlationId?: string,
): ApiError {
  if (error instanceof ApiError) return error;

  if (error instanceof TypeError) {
    // fetch network failure
    return new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Cannot reach the store right now. Check your connection.',
      correlationId,
    });
  }

  return new ApiError({
    status: 500,
    code: 'UNKNOWN_ERROR',
    message: error instanceof Error ? error.message : fallbackMessage,
    correlationId,
  });
}
