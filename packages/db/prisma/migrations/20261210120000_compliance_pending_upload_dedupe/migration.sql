-- Concurrency guard for compliance upload deduplication.
--
-- Repeated submission of the same file declaration converges on one
-- incomplete row. The check-then-insert in the upload-intent path cannot
-- alone prevent two concurrent intents from both inserting; this partial
-- unique index makes the database the authority: at most one pending_upload
-- row may exist per (tenant, type, file name, content type, byte size).
-- Rows that complete, supersede or delete leave the index posture, so the
-- constraint never blocks legitimate re-upload of the same file later.

CREATE UNIQUE INDEX tenant_compliance_documents_pending_dedupe_key
ON tenant_compliance_documents (tenant_id, document_type, file_name, content_type, byte_size)
WHERE status = 'pending_upload' AND deleted_at IS NULL;
