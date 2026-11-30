export type AuditOutcomeTone = 'success' | 'error' | 'warning' | 'neutral';

export { formatDateTime as formatAuditTimestamp } from '../format';

export function toAuditIsoTimestamp(value: string | number | Date | null | undefined) {
  if (value === null || value === undefined || value === '') {
    return undefined;
  }

  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function formatAuditOutcomeLabel(outcome: string | null | undefined) {
  const normalized = normalizeOutcome(outcome);

  switch (normalized) {
    case 'succeeded':
      return 'Succeeded';
    case 'failed':
      return 'Failed';
    case 'partial':
      return 'Partially completed';
    case 'blocked':
      return 'Blocked';
    case 'unknown':
      return 'Unknown';
    default:
      return outcome?.trim() ? humanizeOutcome(outcome) : 'Not recorded';
  }
}

export function getAuditOutcomeTone(outcome: string | null | undefined): AuditOutcomeTone {
  switch (normalizeOutcome(outcome)) {
    case 'succeeded':
      return 'success';
    case 'failed':
    case 'blocked':
      return 'error';
    case 'partial':
    case 'unknown':
      return 'warning';
    default:
      return 'neutral';
  }
}

function normalizeOutcome(outcome: string | null | undefined) {
  const normalized = outcome
    ?.trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');

  switch (normalized) {
    case 'success':
    case 'succeeded':
    case 'complete':
    case 'completed':
      return 'succeeded';
    case 'failure':
    case 'failed':
    case 'error':
      return 'failed';
    case 'partial':
    case 'partially-completed':
    case 'partial-success':
      return 'partial';
    case 'blocked':
    case 'denied':
    case 'rejected':
      return 'blocked';
    case 'unknown':
      return 'unknown';
    default:
      return undefined;
  }
}

function humanizeOutcome(outcome: string) {
  const words = outcome.trim().toLowerCase().replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
