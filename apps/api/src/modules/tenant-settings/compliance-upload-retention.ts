/**
 * Abandoned compliance upload retention configuration.
 *
 * @remarks Upload-token expiry (15 minutes) bounds only the signed URL, not
 * the document: merchants may legitimately pause or retry slow transfers.
 * Abandonment is therefore measured on a separate, configurable retention
 * window — initially 24 hours — after which incomplete rows become eligible
 * for bounded reaping. Rows whose bytes fully arrived are never reaped,
 * because they remain completable through the resume flow.
 */
export const DEFAULT_ABANDONED_UPLOAD_RETENTION_HOURS = 24;

/** Resolves the abandoned-upload retention window in milliseconds. */
export function abandonedUploadRetentionMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.COMPLIANCE_ABANDONED_UPLOAD_RETENTION_HOURS?.trim();
  const hours = raw ? Number(raw) : DEFAULT_ABANDONED_UPLOAD_RETENTION_HOURS;
  if (!Number.isFinite(hours) || hours <= 0) {
    return DEFAULT_ABANDONED_UPLOAD_RETENTION_HOURS * 60 * 60 * 1000;
  }
  return hours * 60 * 60 * 1000;
}
