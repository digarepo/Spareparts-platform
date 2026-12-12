export function statusVariant(status: string): 'success' | 'destructive' | 'warning' | 'neutral' {
  switch (status.trim().toLowerCase()) {
    case 'active':
    case 'success':
    case 'succeeded':
    case 'completed':
    case 'processed':
    case 'ok':
    case 'healthy':
      return 'success';
    case 'suspended':
    case 'rejected':
    case 'failed':
    case 'blocked':
    case 'unavailable':
    case 'down':
      return 'destructive';
    case 'pending':
    case 'invited':
    case 'partial':
    case 'processing':
    case 'timeout':
    case 'degraded':
      return 'warning';
    default:
      return 'neutral';
  }
}
