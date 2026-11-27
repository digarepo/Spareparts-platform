import { Injectable, Logger } from '@nestjs/common';
import {
  BaselineMetrics,
  safeObserve as sharedSafeObserve,
  structuredLogFields as sharedStructuredLogFields,
  type MetricLabels,
  type ObservabilityContext,
} from '@spareparts/observability';
import type { RequestContext } from '@spareparts/contracts';
import { getRequestContext } from './request-context';

export type { MetricLabels } from '@spareparts/observability';
export type { StructuredLogFields } from '@spareparts/observability';

/** Returns mandatory safe observability fields without throwing outside request scope. */
export function structuredLogFields(context?: RequestContext) {
  let ctx: ObservabilityContext | undefined = context;
  if (!ctx) {
    try {
      ctx = getRequestContext();
    } catch {
      ctx = undefined;
    }
  }
  return sharedStructuredLogFields(ctx);
}

/** Executes observability code without allowing telemetry failure to affect behavior. */
export function safeObserve(operation: string, fn: () => void, logger?: Logger): void {
  sharedSafeObserve(operation, fn, (error) => {
    logger?.warn('Observability operation failed safely', {
      operation,
      error: error instanceof Error ? error.message : String(error),
    });
  });
}

/**
 * API metrics facade over the shared baseline hooks. These hooks are
 * descriptive, lossy, and explicitly non-authoritative.
 */
@Injectable()
export class MetricsHooks extends BaselineMetrics {
  constructor() {
    super();
  }
}
