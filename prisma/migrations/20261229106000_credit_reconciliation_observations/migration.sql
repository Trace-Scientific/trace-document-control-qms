-- Observations are local review evidence only. They cannot authorize approval,
-- posting, or external synchronization.
CREATE TABLE "CommercialAccountingCreditObservation" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
 "externalCreditMemoId" text NOT NULL CHECK ("externalCreditMemoId" ~ '^[0-9]{1,200}$'),
 "externalApplicationId" text NOT NULL CHECK ("externalApplicationId" ~ '^[0-9]{1,200}$'),
 "sequence" integer NOT NULL CHECK ("sequence">0),
 "submissionId" uuid NOT NULL,
 "evidenceDigest" text NOT NULL CHECK ("evidenceDigest" ~ '^[a-f0-9]{64}$'),
 "snapshot" jsonb NOT NULL CHECK (jsonb_typeof("snapshot")='object' AND octet_length("snapshot"::text)<=100000),
 "observedAt" timestamptz NOT NULL,
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "actorIdentityId" uuid NOT NULL, "actorMembershipId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE ("connectionId","externalCreditMemoId","sequence"),
 UNIQUE ("connectionId","submissionId"),
 CHECK ("observedAt"<="createdAt")
);
CREATE TABLE "CommercialAccountingCreditObservationDecision" (
 "observationId" uuid PRIMARY KEY REFERENCES "CommercialAccountingCreditObservation"("id") ON DELETE RESTRICT,
 "decision" text NOT NULL CHECK ("decision" IN ('ACKNOWLEDGED','FOLLOW_UP_REQUIRED','WITHDRAWN')),
 "evidenceDigest" text NOT NULL CHECK ("evidenceDigest" ~ '^[a-f0-9]{64}$'),
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "dueAt" date,
 "reobservedAt" timestamptz,
 "actorIdentityId" uuid NOT NULL, "actorMembershipId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (("decision"='FOLLOW_UP_REQUIRED')=("dueAt" IS NOT NULL)),
 CHECK (("decision"='ACKNOWLEDGED')=("reobservedAt" IS NOT NULL))
);
CREATE FUNCTION lock_credit_observation_scope(connection_id uuid, memo_id text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('credit-observation:'||connection_id::text||':'||memo_id,0));
END;
$$;
CREATE FUNCTION enforce_credit_observation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "CommercialAccountingCreditObservation"%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Credit observations are immutable'; END IF;
 IF NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId") OR NOT EXISTS (
  SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=NEW."connectionId" AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE'
 ) THEN RAISE EXCEPTION 'Active sandbox accounting reviewer required'; END IF;
 PERFORM lock_credit_observation_scope(NEW."connectionId",NEW."externalCreditMemoId");
 SELECT * INTO prior FROM "CommercialAccountingCreditObservation" WHERE "connectionId"=NEW."connectionId" AND "externalCreditMemoId"=NEW."externalCreditMemoId" ORDER BY "sequence" DESC LIMIT 1;
 IF NEW."sequence"<>COALESCE(prior."sequence",0)+1 OR (prior."id" IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM "CommercialAccountingCreditObservationDecision" WHERE "observationId"=prior."id"
 )) THEN RAISE EXCEPTION 'Resolve the current observation before recording another'; END IF;
 IF NEW."observedAt" NOT BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp()
 OR NEW."snapshot"->>'externalCreditMemoId' IS DISTINCT FROM NEW."externalCreditMemoId"
 OR NEW."snapshot"->>'externalApplicationId' IS DISTINCT FROM NEW."externalApplicationId"
 OR NEW."snapshot"->'providerValidationRequired' IS DISTINCT FROM 'true'::jsonb
 OR NEW."snapshot"->'executionEnabled' IS DISTINCT FROM 'false'::jsonb
 OR NEW."snapshot"->'preparationEligible' IS DISTINCT FROM 'false'::jsonb
 THEN RAISE EXCEPTION 'Current inspection-only credit evidence required'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CreditObservation_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingCreditObservation"
 FOR EACH ROW EXECUTE FUNCTION enforce_credit_observation();
CREATE FUNCTION enforce_credit_observation_decision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "CommercialAccountingCreditObservation"%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Credit observation decisions are immutable'; END IF;
 SELECT * INTO prior FROM "CommercialAccountingCreditObservation" WHERE "id"=NEW."observationId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Credit observation unavailable'; END IF;
 PERFORM lock_credit_observation_scope(prior."connectionId",prior."externalCreditMemoId");
 IF NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId")
 OR NEW."evidenceDigest"<>prior."evidenceDigest"
 OR (NEW."decision"='WITHDRAWN')<>(NEW."actorIdentityId"=prior."actorIdentityId")
 THEN RAISE EXCEPTION 'Decision must match recorded evidence and reviewer separation'; END IF;
 IF NEW."decision"='ACKNOWLEDGED' AND (NEW."reobservedAt" IS NULL OR NEW."reobservedAt" NOT BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp())
 THEN RAISE EXCEPTION 'Independent acknowledgment requires current matching observation'; END IF;
 IF NEW."decision"='FOLLOW_UP_REQUIRED' AND (NEW."dueAt" IS NULL OR NEW."dueAt"<(clock_timestamp() AT TIME ZONE 'UTC')::date)
 THEN RAISE EXCEPTION 'Follow-up deadline must be current or future'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "CreditObservationDecision_guard" BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingCreditObservationDecision"
 FOR EACH ROW EXECUTE FUNCTION enforce_credit_observation_decision();
