CREATE TABLE "SubscriptionCapacityChange" (
"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
"subscriptionId" uuid NOT NULL REFERENCES "Subscription"("id") ON DELETE RESTRICT,
"actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
"previous" jsonb NOT NULL,"next" jsonb NOT NULL,"reason" text NOT NULL CHECK (length(trim("reason"))>0),
"createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION reject_capacity_change_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Capacity change history is append-only'; END; $$;
CREATE TRIGGER capacity_change_immutable BEFORE UPDATE OR DELETE ON "SubscriptionCapacityChange" FOR EACH ROW EXECUTE FUNCTION reject_capacity_change_mutation();
