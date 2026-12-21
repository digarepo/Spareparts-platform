-- Content-aware compliance upload deduplication.
--
-- Declaration dedupe previously converged on (tenant, type, file name,
-- content type, byte size): two different documents that happen to share
-- a name and byte size would collapse onto one row and one object key,
-- corrupting both. The client now declares a SHA-256 digest of the file
-- bytes and the digest joins the dedupe identity, so only genuinely
-- identical content converges on the same incomplete upload. Pre-existing
-- rows keep a NULL digest and never conflict under the recreated index
-- (NULLs are distinct in PostgreSQL unique indexes); they remain resumable
-- through their original document references.

ALTER TABLE "tenant_compliance_documents" ADD COLUMN "content_sha256" TEXT;

DROP INDEX IF EXISTS tenant_compliance_documents_pending_dedupe_key;

CREATE UNIQUE INDEX tenant_compliance_documents_pending_dedupe_key
ON tenant_compliance_documents (tenant_id, document_type, file_name, content_type, byte_size, content_sha256)
WHERE status = 'pending_upload' AND deleted_at IS NULL;
