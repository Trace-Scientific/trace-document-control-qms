-- Explicit contract allowances; NULL means not recorded, never unlimited.
ALTER TABLE "Subscription" ADD COLUMN "contractIncludedSites" integer CHECK ("contractIncludedSites" >= 0), ADD COLUMN "contractIncludedLimitedUsers" integer CHECK ("contractIncludedLimitedUsers" >= 0);
