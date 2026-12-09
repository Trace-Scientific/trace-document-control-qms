CREATE TABLE "SubscriptionSeatAmendmentCancellation" (
  "amendmentId" uuid PRIMARY KEY REFERENCES "SubscriptionSeatAmendmentDecision"("amendmentId") ON DELETE RESTRICT,
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "reason" text NOT NULL CHECK (char_length(regexp_replace("reason", '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 1 AND 1000),
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TRIGGER seat_amendment_cancellation_immutable
BEFORE UPDATE OR DELETE ON "SubscriptionSeatAmendmentCancellation"
FOR EACH ROW EXECUTE FUNCTION reject_seat_amendment_mutation();

-- A shared unique key also enforces exclusivity for transactions whose
-- snapshot predates the other outcome.
CREATE TABLE "SubscriptionSeatAmendmentOutcome" (
  "amendmentId" uuid PRIMARY KEY REFERENCES "SubscriptionSeatAmendmentDecision"("amendmentId") ON DELETE RESTRICT
);

INSERT INTO "SubscriptionSeatAmendmentOutcome" ("amendmentId")
SELECT "amendmentId" FROM "SubscriptionSeatAmendmentActivation";

CREATE TRIGGER seat_amendment_outcome_immutable
BEFORE UPDATE OR DELETE ON "SubscriptionSeatAmendmentOutcome"
FOR EACH ROW EXECUTE FUNCTION reject_seat_amendment_mutation();

CREATE FUNCTION claim_seat_amendment_outcome() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "SubscriptionSeatAmendmentOutcome" ("amendmentId") VALUES (NEW."amendmentId");
  RETURN NEW;
END;
$$;

CREATE TRIGGER seat_amendment_cancellation_claim_outcome
AFTER INSERT ON "SubscriptionSeatAmendmentCancellation"
FOR EACH ROW EXECUTE FUNCTION claim_seat_amendment_outcome();

CREATE TRIGGER seat_amendment_activation_claim_outcome
AFTER INSERT ON "SubscriptionSeatAmendmentActivation"
FOR EACH ROW EXECUTE FUNCTION claim_seat_amendment_outcome();

-- Both terminal actions acquire the subscription lock before reading history.
CREATE FUNCTION validate_seat_amendment_cancellation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "Subscription" s JOIN "SubscriptionSeatAmendment" a ON a."subscriptionId" = s."id"
    WHERE a."id" = NEW."amendmentId" FOR UPDATE OF s;
  IF NOT EXISTS (
    SELECT 1 FROM "SubscriptionSeatAmendmentDecision" d
    WHERE d."amendmentId" = NEW."amendmentId" AND d."decision" = 'APPROVED'
  ) OR EXISTS (
    SELECT 1 FROM "SubscriptionSeatAmendmentActivation" x WHERE x."amendmentId" = NEW."amendmentId"
  ) THEN
    RAISE EXCEPTION 'Seat amendment is not eligible for cancellation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER seat_amendment_cancellation_validate
BEFORE INSERT ON "SubscriptionSeatAmendmentCancellation"
FOR EACH ROW EXECUTE FUNCTION validate_seat_amendment_cancellation();

CREATE OR REPLACE FUNCTION validate_seat_amendment_activation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "Subscription" s JOIN "SubscriptionSeatAmendment" a ON a."subscriptionId" = s."id"
    WHERE a."id" = NEW."amendmentId" FOR UPDATE OF s;
  IF NOT EXISTS (
    SELECT 1 FROM "SubscriptionSeatAmendment" a JOIN "SubscriptionSeatAmendmentDecision" d ON d."amendmentId" = a."id"
    WHERE a."id" = NEW."amendmentId" AND d."decision" = 'APPROVED'
      AND a."effectiveAt" <= CURRENT_TIMESTAMP AND a."expectedLockVersion" = NEW."previousLockVersion"
  ) OR EXISTS (
    SELECT 1 FROM "SubscriptionSeatAmendmentCancellation" c WHERE c."amendmentId" = NEW."amendmentId"
  ) THEN
    RAISE EXCEPTION 'Seat amendment is not eligible for activation';
  END IF;
  RETURN NEW;
END;
$$;

-- Only the two values backed by an activation event can change. The original
-- guard continues to protect every other contracted term.
CREATE OR REPLACE FUNCTION prevent_subscription_contract_terms_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."contractBillingCadence" IS DISTINCT FROM NEW."contractBillingCadence"
     OR OLD."contractCurrency" IS DISTINCT FROM NEW."contractCurrency"
     OR OLD."contractAdditionalUserRateCents" IS DISTINCT FROM NEW."contractAdditionalUserRateCents"
     OR OLD."contractStorageAllowanceGb" IS DISTINCT FROM NEW."contractStorageAllowanceGb"
     OR OLD."contractTermsNote" IS DISTINCT FROM NEW."contractTermsNote" THEN
    RAISE EXCEPTION 'Subscription contracted commercial terms are immutable after creation';
  END IF;

  IF (OLD."contractBaseAmountCents" IS DISTINCT FROM NEW."contractBaseAmountCents"
      OR OLD."contractIncludedFullUsers" IS DISTINCT FROM NEW."contractIncludedFullUsers")
     AND NOT EXISTS (
       SELECT 1 FROM "SubscriptionSeatAmendment" a
       JOIN "SubscriptionSeatAmendmentActivation" x ON x."amendmentId" = a."id"
       JOIN "PlanVersion" pv ON pv."id" = OLD."planVersionId"
       WHERE a."subscriptionId" = OLD."id"
         AND x."previousLockVersion" = OLD."lockVersion" AND x."nextLockVersion" = NEW."lockVersion"
         AND a."currentAllowance" = COALESCE(OLD."contractIncludedFullUsers", pv."includedFullUsers")
         AND a."currentRecurringCents" = COALESCE(OLD."contractBaseAmountCents", pv."baseAmountCents")
         AND a."currency" = COALESCE(OLD."contractCurrency", pv."currency")
         AND a."cadence" = COALESCE(OLD."contractBillingCadence", pv."billingCadence")::text
         AND a."requestedAllowance" = NEW."contractIncludedFullUsers"
         AND a."revisedRecurringCents" = NEW."contractBaseAmountCents"
     ) THEN
    RAISE EXCEPTION 'Subscription contracted commercial terms are immutable after creation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION apply_seat_amendment_activation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Subscription" s
  SET "contractIncludedFullUsers" = a."requestedAllowance",
      "contractBaseAmountCents" = a."revisedRecurringCents",
      "lockVersion" = NEW."nextLockVersion",
      "updatedAt" = clock_timestamp()
  FROM "SubscriptionSeatAmendment" a
  WHERE a."id" = NEW."amendmentId" AND s."id" = a."subscriptionId"
    AND s."lockVersion" = NEW."previousLockVersion" AND s."status" = 'ACTIVE'
    AND s."startsAt" <= a."effectiveAt" AND s."endsAt" > CURRENT_TIMESTAMP;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Seat amendment no longer matches the subscription';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER seat_amendment_activation_apply
AFTER INSERT ON "SubscriptionSeatAmendmentActivation"
FOR EACH ROW EXECUTE FUNCTION apply_seat_amendment_activation();
