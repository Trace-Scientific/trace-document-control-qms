-- Explicit complete empty sandbox statement inventories are legitimate evidence for inactive accounts.
-- Existing comparisons remain immutable; the source-count guard is tightened to require complete coverage for zero rows.
ALTER TABLE "CommercialAccountingStatementComparison"
  DROP CONSTRAINT "CommercialAccountingStatementComparison_sourceCount_check",
  ADD CONSTRAINT "CommercialAccountingStatementComparison_source_count_guard"
    CHECK ("sourceCount" BETWEEN 0 AND 2000 AND ("sourceCount">0 OR "coverage"='COMPLETE_MAPPED_CUSTOMER'));

-- Internal sandbox closeout evidence; never closes an accounting period or changes financial records.
CREATE TABLE "CommercialAccountingPeriodCloseout" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
  "customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
  "periodStart" date NOT NULL CHECK (EXTRACT(DAY FROM "periodStart")=1),
  "sequence" integer NOT NULL CHECK ("sequence">0),
  "submissionKey" uuid NOT NULL UNIQUE,
  "evidenceDigest" text NOT NULL CHECK ("evidenceDigest" ~ '^[a-f0-9]{64}$'),
  "readiness" text NOT NULL CHECK ("readiness" IN ('READY','HELD')),
  "blockerCount" integer NOT NULL CHECK ("blockerCount">=0),
  "snapshot" jsonb NOT NULL CHECK (jsonb_typeof("snapshot")='object' AND
    jsonb_typeof("snapshot"->'blockers') IS NOT DISTINCT FROM 'array'
    AND jsonb_array_length("snapshot"->'blockers')="blockerCount"),
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("connectionId","customerAccountId","periodStart","sequence"),
  CHECK (("readiness"='READY')=("blockerCount"=0))
);
CREATE INDEX "CommercialAccountingPeriodCloseout_portfolio" ON "CommercialAccountingPeriodCloseout" ("connectionId","periodStart","customerAccountId","sequence" DESC);

CREATE TABLE "CommercialAccountingPeriodCloseoutDecision" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "closeoutId" uuid NOT NULL UNIQUE REFERENCES "CommercialAccountingPeriodCloseout"("id") ON DELETE RESTRICT,
  "submissionKey" uuid NOT NULL UNIQUE,
  "evidenceDigest" text NOT NULL CHECK ("evidenceDigest" ~ '^[a-f0-9]{64}$'),
  "decision" text NOT NULL CHECK ("decision" IN ('ACCEPT_LOCAL_READY','ACKNOWLEDGE_HELD','RETURN_FOR_FOLLOWUP','WITHDRAW')),
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION enforce_accounting_period_closeout() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "CommercialAccountingPeriodCloseout"%ROWTYPE; prior_decision text;
BEGIN
  -- The exact customer serializes proposals and independent decisions for this scope.
  PERFORM 1 FROM "CustomerAccount" WHERE "id"=NEW."customerAccountId" FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=NEW."connectionId"
    AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX')
    OR NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId")
  THEN RAISE EXCEPTION 'Active sandbox accounting closeout reviewer required'; END IF;
  IF NEW."periodStart"+interval '1 month'>(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date
  THEN RAISE EXCEPTION 'Closeout period has not ended'; END IF;
  IF NEW."snapshot"->>'evidenceDigest' IS DISTINCT FROM NEW."evidenceDigest"
    OR NEW."snapshot"->>'connectionId' IS DISTINCT FROM NEW."connectionId"::text
    OR NEW."snapshot"->>'customerAccountId' IS DISTINCT FROM NEW."customerAccountId"::text
    OR NEW."snapshot"->>'month' IS DISTINCT FROM to_char(NEW."periodStart",'YYYY-MM')
    OR NEW."snapshot"->>'readiness' IS DISTINCT FROM NEW."readiness"
    OR NEW."snapshot"->>'providerVerified' IS DISTINCT FROM 'false'
    OR NEW."snapshot"->>'periodLocked' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Invalid closeout snapshot scope or readiness'; END IF;
  SELECT * INTO prior FROM "CommercialAccountingPeriodCloseout"
    WHERE "connectionId"=NEW."connectionId" AND "customerAccountId"=NEW."customerAccountId" AND "periodStart"=NEW."periodStart"
    ORDER BY "sequence" DESC LIMIT 1;
  IF NEW."sequence"<>COALESCE(prior."sequence",0)+1 THEN RAISE EXCEPTION 'Current closeout revision required'; END IF;
  IF prior."id" IS NOT NULL THEN
    SELECT "decision" INTO prior_decision FROM "CommercialAccountingPeriodCloseoutDecision" WHERE "closeoutId"=prior."id";
    IF prior_decision IS NULL THEN RAISE EXCEPTION 'Previous closeout still awaits decision'; END IF;
    IF prior_decision='ACCEPT_LOCAL_READY' AND prior."evidenceDigest"=NEW."evidenceDigest"
    THEN RAISE EXCEPTION 'Unchanged ready evidence already reviewed'; END IF;
  END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingPeriodCloseout_guard" BEFORE INSERT ON "CommercialAccountingPeriodCloseout"
  FOR EACH ROW EXECUTE FUNCTION enforce_accounting_period_closeout();

CREATE FUNCTION enforce_accounting_period_decision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE proposal "CommercialAccountingPeriodCloseout"%ROWTYPE;
BEGIN
  SELECT * INTO proposal FROM "CommercialAccountingPeriodCloseout" WHERE "id"=NEW."closeoutId";
  IF NOT FOUND THEN RAISE EXCEPTION 'Closeout proposal required'; END IF;
  PERFORM 1 FROM "CustomerAccount" WHERE "id"=proposal."customerAccountId" FOR UPDATE;
  IF NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId")
    OR NEW."evidenceDigest"<>proposal."evidenceDigest"
    OR EXISTS (SELECT 1 FROM "CommercialAccountingPeriodCloseout" p WHERE p."connectionId"=proposal."connectionId"
      AND p."customerAccountId"=proposal."customerAccountId" AND p."periodStart"=proposal."periodStart" AND p."sequence">proposal."sequence")
  THEN RAISE EXCEPTION 'Current closeout evidence and active reviewer required'; END IF;
  IF NEW."decision"='WITHDRAW' THEN
    IF NEW."actorIdentityId"<>proposal."actorIdentityId" THEN RAISE EXCEPTION 'Only proposer may withdraw'; END IF;
  ELSIF NEW."actorIdentityId"=proposal."actorIdentityId" THEN RAISE EXCEPTION 'Independent closeout reviewer required';
  END IF;
  IF (NEW."decision"='ACCEPT_LOCAL_READY' AND proposal."readiness"<>'READY')
    OR (NEW."decision"='ACKNOWLEDGE_HELD' AND proposal."readiness"<>'HELD')
  THEN RAISE EXCEPTION 'Decision does not match closeout readiness'; END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingPeriodCloseoutDecision_guard" BEFORE INSERT ON "CommercialAccountingPeriodCloseoutDecision"
  FOR EACH ROW EXECUTE FUNCTION enforce_accounting_period_decision();

CREATE FUNCTION reject_accounting_period_closeout_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Period closeout evidence and decisions are append-only'; END $$;
CREATE TRIGGER "CommercialAccountingPeriodCloseout_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingPeriodCloseout"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_period_closeout_mutation();
CREATE TRIGGER "CommercialAccountingPeriodCloseoutDecision_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingPeriodCloseoutDecision"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_period_closeout_mutation();
