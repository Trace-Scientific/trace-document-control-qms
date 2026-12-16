-- Explicitly configured accounting item for subscription invoice exports.
CREATE TABLE "CommercialAccountingItemMap" (
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "purpose" text NOT NULL CHECK ("purpose" IN ('SUBSCRIPTION_SERVICE')),
 "externalItemId" text NOT NULL CHECK ("externalItemId" ~ '^[0-9]{1,200}$'),
 "externalItemName" text NOT NULL CHECK (length(btrim("externalItemName")) BETWEEN 1 AND 500),
 "createdByIdentityId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("connectionId","purpose")
);
-- No default item, income account, tax treatment, or external request is configured.
