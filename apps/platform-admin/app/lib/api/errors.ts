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
  readonly operation?: string;
  readonly issuePaths: readonly string[];

  constructor(
    message: string,
    correlationId?: string,
    options: { operation?: string; issuePaths?: readonly string[] } = {},
  ) {
    super(message);
    this.name = 'ContractValidationError';
    this.correlationId = correlationId;
    this.operation = options.operation;
    this.issuePaths = options.issuePaths ?? [];
  }
}

export function normalizeApiError(
  error: unknown,
  fallbackMessage = 'Request failed',
  correlationId?: string,
): ApiError {
  if (error instanceof ApiError) return error;

  if (error instanceof DOMException && error.name === 'AbortError') {
    return new ApiError({
      status: 0,
      code: 'REQUEST_ABORTED',
      message: 'The request was aborted.',
      correlationId,
    });
  }

  if (error instanceof TypeError) {
    return new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'The API is unreachable.',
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
