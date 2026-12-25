export interface ObservabilityContext {
  correlationId?: unknown;
  tenantId?: unknown;
  actor?: unknown;
}

export interface StructuredLogFields {
  request_id: string | null;
  tenant_id: string | null;
  scope: string | null;
  actor_id: string | null;
}

function safeString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Returns mandatory safe observability fields without throwing for missing,
 * malformed, or partial context. Actor identifiers are optional because
 * anonymous and customer actors do not necessarily have internal user IDs.
 */
export function structuredLogFields(context?: ObservabilityContext | null): StructuredLogFields {
  const actor =
    context?.actor && typeof context.actor === 'object'
      ? (context.actor as Record<string, unknown>)
      : undefined;
  return {
    request_id: safeString(context?.correlationId),
    tenant_id: safeString(context?.tenantId) ?? safeString(actor?.['tenantId']),
    scope: safeString(actor?.['scope']),
    actor_id:
      safeString(actor?.['userId']) ??
      safeString(actor?.['accountId']) ??
      safeString(actor?.['id']),
  };
}

/** Executes telemetry code without allowing telemetry failure to affect behavior. */
export function safeObserve(
  operation: string,
  fn: () => void,
  onError?: (error: unknown) => void,
): void {
  try {
    fn();
  } catch (error) {
    try {
      onError?.(error);
    } catch {
      // Observability failure containment must itself be non-throwing.
    }
  }
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * Key fragments whose values must never appear in telemetry (OBS15-002/020).
 * Covers credential material, session tokens, and direct customer contact
 * data. Matching is case-insensitive on the full key path.
 */
const REDACTED_KEY_PATTERN =
  /password|passwd|secret|token|authorization|cookie|credential|otp|totp|recovery|api[-_]?key|phone|email|recipient/i;

const REDACTED = '[redacted]';

function redactObjectEntries(
  entries: [string, unknown][],
  seen: WeakSet<object>,
): [string, unknown][] {
  return entries.map(([key, item]) => [
    key,
    REDACTED_KEY_PATTERN.test(key) ? REDACTED : safeJsonValue(item, seen),
  ]);
}

function safeJsonValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value;
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map((item) => safeJsonValue(item, seen));
  if (typeof value === 'object') {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    return Object.fromEntries(
      redactObjectEntries(Object.entries(value as Record<string, unknown>), seen),
    );
  }
  return String(value);
}

/**
 * Produces a bounded JSON log line with mandatory context fields. This helper
 * never throws, including for circular or otherwise unusual metadata.
 */
export function formatStructuredLog(
  level: LogLevel,
  message: string,
  context?: ObservabilityContext | null,
  metadata: Record<string, unknown> = {},
): string {
  try {
    return JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      message: String(message),
      ...structuredLogFields(context),
      metadata: safeJsonValue(metadata),
    });
  } catch {
    return JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      message: 'structured_log_format_failed',
      request_id: null,
      tenant_id: null,
      scope: null,
      actor_id: null,
      metadata: {},
    });
  }
}

export interface MetricLabels {
  route_class?: string;
  scope?: string | null;
  status_class?: string;
  dependency?: string;
  result?: string;
  stage?: string;
}

export interface MetricsSnapshot {
  counters: Record<string, number>;
  latency: Record<string, { count: number; averageMs: number }>;
}

/**
 * Baseline in-process metrics hooks. These are descriptive, lossy, and
 * explicitly non-authoritative. Tenant identifiers are intentionally absent
 * from labels to avoid cardinality explosion and tenant-behavior inference.
 */
export class BaselineMetrics {
  private readonly counters = new Map<string, number>();
  private readonly latencyObservations = new Map<string, { count: number; totalMs: number }>();

  constructor(private readonly enabled = true) {}

  incrementCounter(name: string, labels: MetricLabels = {}): void {
    if (!this.enabled) return;
    const key = this.key(name, labels);
    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
  }

  observeLatency(name: string, durationMs: number, labels: MetricLabels = {}): void {
    if (!this.enabled || !Number.isFinite(durationMs) || durationMs < 0) return;
    const key = this.key(name, labels);
    const current = this.latencyObservations.get(key) ?? { count: 0, totalMs: 0 };
    current.count += 1;
    current.totalMs += durationMs;
    this.latencyObservations.set(key, current);
  }

  snapshot(): MetricsSnapshot {
    if (!this.enabled) return { counters: {}, latency: {} };
    return {
      counters: Object.fromEntries(this.counters),
      latency: Object.fromEntries(
        [...this.latencyObservations].map(([key, value]) => [
          key,
          { count: value.count, averageMs: value.totalMs / value.count },
        ]),
      ),
    };
  }

  private key(name: string, labels: MetricLabels): string {
    if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('Metric names must be snake case');
    const labelText = Object.entries(labels)
      .filter(([, value]) => value !== undefined && value !== null)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${String(value).replace(/[^a-zA-Z0-9_-]/g, '_')}`)
      .join(',');
    return labelText ? `${name}{${labelText}}` : name;
  }
}
