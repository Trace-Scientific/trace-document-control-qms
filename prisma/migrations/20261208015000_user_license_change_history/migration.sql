CREATE TABLE "CommercialUserLicenseChange" (
"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
"customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
"userId" uuid NOT NULL,
"actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
"previousClass" text CHECK ("previousClass" IN ('FULL','LIMITED','NON_BILLABLE')),
"nextClass" text CHECK ("nextClass" IN ('FULL','LIMITED','NON_BILLABLE')),
"reason" text NOT NULL CHECK (length(trim("reason"))>0),
"createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER commercial_user_license_change_immutable BEFORE UPDATE OR DELETE ON "CommercialUserLicenseChange" FOR EACH ROW EXECUTE FUNCTION reject_capacity_change_mutation();
