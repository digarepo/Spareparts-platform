export interface MerchantTelemetryEvent {
  feature: string;
  action: string;
  route?: string;
  status?: number;
  correlationId?: string;
  permissionId?: string;
}

export type MerchantTelemetryReporter = (event: MerchantTelemetryEvent) => void;

const consoleTelemetryReporter: MerchantTelemetryReporter = (event) => {
  console.warn('Admin client diagnostic', event);
};

let activeTelemetryReporter = consoleTelemetryReporter;

export function setAdminTelemetryReporter(reporter?: MerchantTelemetryReporter): () => void {
  const previousReporter = activeTelemetryReporter;
  activeTelemetryReporter = reporter ?? consoleTelemetryReporter;

  return () => {
    activeTelemetryReporter = previousReporter;
  };
}

export function logAdminTelemetry(input: MerchantTelemetryEvent): void {
  const feature = sanitizeTelemetryToken(input.feature, 120);
  const action = sanitizeTelemetryToken(input.action, 120);
  if (!feature || !action) return;

  const event: MerchantTelemetryEvent = { feature, action };
  const route = input.route ? sanitizeAdminRoute(input.route) : undefined;
  const correlationId = input.correlationId
    ? sanitizeTelemetryToken(input.correlationId, 160)
    : undefined;
  const permissionId = input.permissionId
    ? sanitizeTelemetryToken(input.permissionId, 160)
    : undefined;

  if (route) event.route = route;
  if (typeof input.status === 'number' && Number.isInteger(input.status) && input.status >= 0) {
    event.status = input.status;
  }
  if (correlationId) event.correlationId = correlationId;
  if (permissionId) event.permissionId = permissionId;

  try {
    activeTelemetryReporter(event);
  } catch {
    return;
  }
}

export function sanitizeAdminRoute(route: string): string | undefined {
  const trimmed = route.trim();
  if (!trimmed) return undefined;

  let path = trimmed;
  try {
    if (/^https?:\/\//i.test(path)) path = new URL(path).pathname;
  } catch {
    return undefined;
  }

  path = path.split(/[?#]/, 1)[0] || '/';
  if (!path.startsWith('/')) path = `/${path}`;

  const segments = path.split('/').map((segment) => {
    if (!segment) return segment;
    if (looksLikeResourceId(segment)) return ':id';
    return segment;
  });

  return segments.join('/').slice(0, 180);
}

function sanitizeTelemetryToken(value: string, maxLength: number): string | undefined {
  const sanitized = value.replace(/\s+/g, ' ').trim();
  if (!sanitized) return undefined;
  return sanitized.slice(0, maxLength);
}

function looksLikeResourceId(segment: string): boolean {
  if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(segment)) return true;
  return (
    segment.length >= 20 &&
    /^[A-Za-z0-9_-]+$/.test(segment) &&
    (/[0-9]/.test(segment) || /[A-Z]/.test(segment) || segment.length >= 24)
  );
}
