export function statusVariant(status: string): 'success' | 'destructive' | 'warning' | 'neutral' {
  switch (status.trim().toLowerCase()) {
    case 'active':
    case 'success':
    case 'succeeded':
    case 'completed':
    case 'processed':
      return 'success';
    case 'suspended':
    case 'failed':
    case 'blocked':
      return 'destructive';
    case 'pending':
    case 'invited':
    case 'partial':
    case 'processing':
    case 'timeout':
      return 'warning';
    default:
      return 'neutral';
  }
}
