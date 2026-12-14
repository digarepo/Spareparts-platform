export function statusVariant(status: string): 'success' | 'destructive' | 'warning' | 'neutral' {
  switch (status.trim().toLowerCase()) {
    case 'active':
    case 'success':
    case 'succeeded':
    case 'completed':
    case 'processed':
    case 'ok':
    case 'healthy':
    case 'confirmed':
    case 'paid':
    case 'covered':
    case 'fulfilled':
    case 'delivered':
    case 'published':
      return 'success';
    case 'suspended':
    case 'failed':
    case 'blocked':
    case 'unavailable':
    case 'down':
    case 'cancelled':
    case 'exception':
      return 'destructive';
    case 'pending':
    case 'invited':
    case 'partial':
    case 'processing':
    case 'timeout':
    case 'degraded':
    case 'in_progress':
    case 'shipped':
    case 'packed':
    case 'ready_for_pickup':
    case 'dispatched':
    case 'handed_to_carrier':
    case 'in_transit':
    case 'out_for_delivery':
    case 'shipment_accepted':
    case 'arrived_at_facility':
    case 'departed_facility':
    case 'correction':
    case 'draft':
      return 'warning';
    default:
      return 'neutral';
  }
}

/** Formats a snake_case or kebab status code as a readable label. */
export function formatStatusLabel(status: string): string {
  const normalized = status.trim().replace(/[-_]+/g, ' ');
  return normalized ? normalized.replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Unknown';
}
