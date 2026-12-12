CREATE TABLE "SubscriptionSeatAmendmentActivation" (
 "amendmentId" uuid PRIMARY KEY REFERENCES "SubscriptionSeatAmendmentDecision"("amendmentId") ON DELETE RESTRICT,
 "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "previousLockVersion" integer NOT NULL CHECK ("previousLockVersion" >= 0),
 "nextLockVersion" integer NOT NULL CHECK ("nextLockVersion" = "previousLockVersion" + 1),
 "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER seat_amendment_activation_immutable BEFORE UPDATE OR DELETE ON "SubscriptionSeatAmendmentActivation" FOR EACH ROW EXECUTE FUNCTION reject_seat_amendment_mutation();
CREATE FUNCTION validate_seat_amendment_activation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (
 SELECT 1 FROM "SubscriptionSeatAmendment" a JOIN "SubscriptionSeatAmendmentDecision" d ON d."amendmentId"=a."id"
 WHERE a."id"=NEW."amendmentId" AND d."decision"='APPROVED' AND a."effectiveAt"<=CURRENT_TIMESTAMP AND a."expectedLockVersion"=NEW."previousLockVersion"
 ) THEN RAISE EXCEPTION 'Seat amendment is not eligible for activation'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER seat_amendment_activation_validate BEFORE INSERT ON "SubscriptionSeatAmendmentActivation" FOR EACH ROW EXECUTE FUNCTION validate_seat_amendment_activation();
