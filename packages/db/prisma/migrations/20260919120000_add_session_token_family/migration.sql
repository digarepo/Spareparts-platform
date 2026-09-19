-- Bind refresh-token families to sessions for the pre-auth refresh boundary.
ALTER TABLE "Session" ADD COLUMN "tokenFamily" TEXT;
CREATE UNIQUE INDEX "Session_tokenFamily_key" ON "Session"("tokenFamily");
