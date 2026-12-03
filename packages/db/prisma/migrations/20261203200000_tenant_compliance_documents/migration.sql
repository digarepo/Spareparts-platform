-- Tenant compliance documents: merchant-uploaded licensing evidence (private).
CREATE TABLE "tenant_compliance_documents" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "document_type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending_upload',
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "byte_size" BIGINT NOT NULL,
    "object_key" TEXT NOT NULL,
    "uploaded_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "tenant_compliance_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tenant_compliance_documents_object_key_key" UNIQUE ("object_key")
);

CREATE INDEX "tenant_compliance_documents_tenant_idx" ON "tenant_compliance_documents"("tenant_id", "created_at");
