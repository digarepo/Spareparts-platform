-- staff_invitation_tokens is a privilege-protected credential artifact: the
-- raw token is a bearer secret, only the SHA-256 hash is stored. Read/write
-- flows only through the bounded pre-auth accept boundary and staff invite.
GRANT SELECT, INSERT, UPDATE ON "staff_invitation_tokens" TO spareparts_app;
