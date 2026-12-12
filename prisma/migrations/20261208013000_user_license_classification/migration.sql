-- Classification is commercial metadata only, not an authorization grant.
ALTER TABLE "User" ADD COLUMN "commercialLicenseClass" text CHECK ("commercialLicenseClass" IN ('FULL','LIMITED','NON_BILLABLE'));
