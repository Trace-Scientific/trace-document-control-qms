CREATE TABLE "BillingSupportResolution" (
  "requestId" UUID PRIMARY KEY REFERENCES "HelpSupportRequest"("id") ON DELETE RESTRICT,
  "publishedByIdentityId" UUID NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "message" TEXT NOT NULL CHECK (char_length(btrim("message")) BETWEEN 1 AND 1500),
  "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION reject_billing_support_resolution_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Billing support resolutions are append-only';
END;
$$;

CREATE TRIGGER billing_support_resolution_immutable
BEFORE UPDATE OR DELETE ON "BillingSupportResolution"
FOR EACH ROW EXECUTE FUNCTION reject_billing_support_resolution_mutation();
