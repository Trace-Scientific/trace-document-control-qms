CREATE TABLE "SubscriptionSeatAmendment" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "subscriptionId" uuid NOT NULL REFERENCES "Subscription"("id") ON DELETE RESTRICT,
  "createdByIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "expectedLockVersion" integer NOT NULL CHECK ("expectedLockVersion" >= 0),
  "currentAllowance" integer NOT NULL CHECK ("currentAllowance" >= 0),
  "requestedAllowance" integer NOT NULL CHECK ("requestedAllowance" > "currentAllowance"),
  "rateCents" integer NOT NULL CHECK ("rateCents" >= 0),
  "currentRecurringCents" integer NOT NULL CHECK ("currentRecurringCents" >= 0),
  "revisedRecurringCents" integer NOT NULL CHECK ("revisedRecurringCents"::bigint = "currentRecurringCents"::bigint + ("requestedAllowance"::bigint - "currentAllowance") * "rateCents"),
  "currency" text NOT NULL CHECK ("currency" ~ '^[A-Z]{3}$'),
  "cadence" text NOT NULL CHECK ("cadence" IN ('MONTHLY','ANNUAL')),
  "effectiveAt" timestamptz NOT NULL,
  "reason" text NOT NULL CHECK (length(trim("reason")) BETWEEN 1 AND 1000),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("id","createdByIdentityId")
);
CREATE INDEX "SubscriptionSeatAmendment_subscription_idx" ON "SubscriptionSeatAmendment" ("subscriptionId","createdAt");
CREATE TABLE "SubscriptionSeatAmendmentDecision" (
  "amendmentId" uuid PRIMARY KEY,
  "creatorIdentityId" uuid NOT NULL,
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "decision" text NOT NULL CHECK ("decision" IN ('APPROVED','REJECTED')),
  "reason" text NOT NULL CHECK (length(trim("reason")) BETWEEN 1 AND 1000),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY ("amendmentId","creatorIdentityId") REFERENCES "SubscriptionSeatAmendment"("id","createdByIdentityId") ON DELETE RESTRICT,
  CHECK ("actorIdentityId" <> "creatorIdentityId")
);
CREATE FUNCTION reject_seat_amendment_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Seat amendment records are append-only'; END; $$;
CREATE TRIGGER seat_amendment_immutable BEFORE UPDATE OR DELETE ON "SubscriptionSeatAmendment" FOR EACH ROW EXECUTE FUNCTION reject_seat_amendment_mutation();
CREATE TRIGGER seat_amendment_decision_immutable BEFORE UPDATE OR DELETE ON "SubscriptionSeatAmendmentDecision" FOR EACH ROW EXECUTE FUNCTION reject_seat_amendment_mutation();
