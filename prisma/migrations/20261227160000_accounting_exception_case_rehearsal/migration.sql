-- Accounting ownership and correction simulations only; no provider or ledger mutations.
CREATE TABLE "CommercialAccountingExceptionCaseEvent" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
  "customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
  "sourceKind" text NOT NULL CHECK ("sourceKind" IN ('STATEMENT_EXCEPTION','CUSTOMER_EXPORT')),
  "sourceId" uuid NOT NULL,
  "rowOrdinal" integer NOT NULL CHECK ("rowOrdinal" BETWEEN 0 AND 6000),
  "sequence" integer NOT NULL CHECK ("sequence">0),
  "sourceDigest" text NOT NULL CHECK ("sourceDigest" ~ '^[a-f0-9]{64}$'),
  "submissionKey" uuid NOT NULL UNIQUE,
  "action" text NOT NULL CHECK ("action" IN ('ASSIGN','REASSIGN','FOLLOW_UP','ESCALATE','ACKNOWLEDGE','REOPEN')),
  "state" text NOT NULL CHECK ("state" IN ('OPEN','ACKNOWLEDGED')),
  "ownerIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "ownerMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "priority" text NOT NULL CHECK ("priority" IN ('NORMAL','HIGH','URGENT')),
  "dueAt" timestamptz,
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("connectionId","sourceKind","sourceId","rowOrdinal","sequence"),
  CHECK (("sourceKind"='CUSTOMER_EXPORT')=("rowOrdinal"=0)),
  CHECK (("action"='ACKNOWLEDGE')=("state"='ACKNOWLEDGED')),
  CHECK (("state"='OPEN')=("dueAt" IS NOT NULL)),
  CHECK ("dueAt" IS NULL OR "dueAt">"recordedAt")
);
CREATE INDEX "CommercialAccountingExceptionCaseEvent_customer" ON "CommercialAccountingExceptionCaseEvent" ("connectionId","customerAccountId","sourceKind","sourceId","rowOrdinal","sequence" DESC);

CREATE TABLE "CommercialAccountingCorrectionRehearsal" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "comparisonId" uuid NOT NULL REFERENCES "CommercialAccountingStatementComparison"("id") ON DELETE RESTRICT,
  "rowOrdinal" integer NOT NULL CHECK ("rowOrdinal" BETWEEN 1 AND 6000),
  "caseEventId" uuid NOT NULL REFERENCES "CommercialAccountingExceptionCaseEvent"("id") ON DELETE RESTRICT,
  "approvalId" uuid NOT NULL REFERENCES "CommercialAccountingStatementReview"("id") ON DELETE RESTRICT,
  "submissionKey" uuid NOT NULL UNIQUE,
  "strategy" text NOT NULL CHECK ("strategy" IN ('REVIEW_ONLY','REHEARSE_REVERSAL','REHEARSE_REPLACEMENT')),
  "evidenceDigest" text NOT NULL CHECK ("evidenceDigest" ~ '^[a-f0-9]{64}$'),
  "snapshot" jsonb NOT NULL CHECK (jsonb_typeof("snapshot")='object'),
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CommercialAccountingCorrectionRehearsal_scope" ON "CommercialAccountingCorrectionRehearsal" ("comparisonId","rowOrdinal","recordedAt" DESC,"id");
CREATE TABLE "CommercialAccountingCorrectionRehearsalDecision" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "rehearsalId" uuid NOT NULL UNIQUE REFERENCES "CommercialAccountingCorrectionRehearsal"("id") ON DELETE RESTRICT,
  "submissionKey" uuid NOT NULL UNIQUE,
  "evidenceDigest" text NOT NULL CHECK ("evidenceDigest" ~ '^[a-f0-9]{64}$'),
  "decision" text NOT NULL CHECK ("decision" IN ('ACKNOWLEDGE_SIMULATION','RETURN_FOR_FOLLOWUP')),
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION enforce_accounting_exception_case_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "CommercialAccountingExceptionCaseEvent"%ROWTYPE; current_exception boolean;
BEGIN
  PERFORM 1 FROM "CustomerAccount" WHERE "id"=NEW."customerAccountId" FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=NEW."connectionId" AND "environment"='SANDBOX' AND "provider"='QUICKBOOKS_ONLINE')
    OR NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId")
    OR NOT accounting_statement_reviewer_active(NEW."ownerIdentityId",NEW."ownerMembershipId")
  THEN RAISE EXCEPTION 'Active sandbox accounting actor and owner required'; END IF;
  IF NEW."sourceKind"='STATEMENT_EXCEPTION' THEN
    SELECT true INTO current_exception FROM "CommercialAccountingStatementComparison" s WHERE s."id"=NEW."sourceId" AND s."connectionId"=NEW."connectionId"
      AND s."customerAccountId"=NEW."customerAccountId" AND jsonb_array_length(s."result"->'rows'->(NEW."rowOrdinal"-1)->'flags')>0;
  ELSE
    SELECT (j."status" IN ('FAILED','REVIEW_REQUIRED') OR (j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP)
      OR (j."status"='SUCCEEDED' AND m."customerAccountId" IS NULL)) INTO current_exception
    FROM "CommercialAccountingSyncJob" j LEFT JOIN "CommercialAccountingCustomerMap" m
      ON m."connectionId"=j."connectionId" AND m."customerAccountId"=NEW."customerAccountId"
    WHERE j."id"=NEW."sourceId" AND j."connectionId"=NEW."connectionId" AND j."operation"='CUSTOMER_EXPORT' AND j."sourceKey"=NEW."customerAccountId"::text;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Exact accounting exception source required'; END IF;
  SELECT * INTO prior FROM "CommercialAccountingExceptionCaseEvent" WHERE "connectionId"=NEW."connectionId" AND "sourceKind"=NEW."sourceKind"
    AND "sourceId"=NEW."sourceId" AND "rowOrdinal"=NEW."rowOrdinal" ORDER BY "sequence" DESC LIMIT 1;
  IF NEW."sequence"<>COALESCE(prior."sequence",0)+1 THEN RAISE EXCEPTION 'Current case sequence required'; END IF;
  IF prior."id" IS NULL THEN
    IF NEW."action"<>'ASSIGN' OR current_exception IS NOT TRUE THEN RAISE EXCEPTION 'Initial assignment requires current exception'; END IF;
  ELSIF prior."customerAccountId"<>NEW."customerAccountId" THEN RAISE EXCEPTION 'Case scope immutable';
  ELSIF prior."state"='ACKNOWLEDGED' THEN
    IF NEW."action"<>'REOPEN' THEN RAISE EXCEPTION 'Acknowledged tracking case must be reopened first'; END IF;
  ELSE
    IF NEW."action" NOT IN ('REASSIGN','FOLLOW_UP','ESCALATE','ACKNOWLEDGE') THEN RAISE EXCEPTION 'Open case action required'; END IF;
    IF NEW."action"='REASSIGN' THEN
      IF ROW(NEW."ownerIdentityId",NEW."ownerMembershipId")=ROW(prior."ownerIdentityId",prior."ownerMembershipId") THEN RAISE EXCEPTION 'Different owner required'; END IF;
    ELSE
      IF ROW(NEW."ownerIdentityId",NEW."ownerMembershipId")<>ROW(prior."ownerIdentityId",prior."ownerMembershipId") THEN RAISE EXCEPTION 'Reassign owner explicitly'; END IF;
      IF NEW."action" IN ('FOLLOW_UP','ACKNOWLEDGE') AND ROW(NEW."actorIdentityId",NEW."actorMembershipId")<>ROW(prior."ownerIdentityId",prior."ownerMembershipId")
      THEN RAISE EXCEPTION 'Current owner required'; END IF;
      IF NEW."action"='ESCALATE' AND (NEW."priority"='NORMAL' OR (prior."priority"='URGENT' AND NEW."priority"<>'URGENT')
        OR (prior."priority"=NEW."priority" AND prior."dueAt">CURRENT_TIMESTAMP))
      THEN RAISE EXCEPTION 'Escalation must increase priority or renew overdue escalation'; END IF;
      IF NEW."action" IN ('FOLLOW_UP','ACKNOWLEDGE') AND NEW."priority"<>prior."priority" THEN RAISE EXCEPTION 'Use explicit escalation or reassignment'; END IF;
    END IF;
  END IF;
  IF NEW."action"='ACKNOWLEDGE' AND NEW."sourceKind"='STATEMENT_EXCEPTION' AND EXISTS (
    SELECT 1 FROM "CommercialAccountingCorrectionRehearsal" r LEFT JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"
    WHERE r."comparisonId"=NEW."sourceId" AND r."rowOrdinal"=NEW."rowOrdinal" AND d."id" IS NULL)
  THEN RAISE EXCEPTION 'Pending correction simulation must be reviewed or returned first'; END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingExceptionCaseEvent_guard" BEFORE INSERT ON "CommercialAccountingExceptionCaseEvent"
  FOR EACH ROW EXECUTE FUNCTION enforce_accounting_exception_case_event();

CREATE FUNCTION enforce_accounting_correction_rehearsal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "CommercialAccountingStatementComparison"%ROWTYPE; latest "CommercialAccountingExceptionCaseEvent"%ROWTYPE; plan "CommercialAccountingStatementReview"%ROWTYPE;
BEGIN
  SELECT * INTO s FROM "CommercialAccountingStatementComparison" WHERE "id"=NEW."comparisonId";
  IF NOT FOUND THEN RAISE EXCEPTION 'Statement comparison required'; END IF;
  PERFORM 1 FROM "CustomerAccount" WHERE "id"=s."customerAccountId" FOR UPDATE;
  SELECT * INTO latest FROM "CommercialAccountingExceptionCaseEvent" WHERE "connectionId"=s."connectionId" AND "customerAccountId"=s."customerAccountId"
    AND "sourceKind"='STATEMENT_EXCEPTION' AND "sourceId"=s."id" AND "rowOrdinal"=NEW."rowOrdinal" ORDER BY "sequence" DESC LIMIT 1;
  SELECT * INTO plan FROM "CommercialAccountingStatementReview" WHERE "comparisonId"=s."id" AND "rowOrdinal"=NEW."rowOrdinal" ORDER BY "sequence" DESC LIMIT 1;
  IF latest."id" IS DISTINCT FROM NEW."caseEventId" OR latest."state"<>'OPEN'
    OR ROW(latest."ownerIdentityId",latest."ownerMembershipId")<>ROW(NEW."actorIdentityId",NEW."actorMembershipId")
    OR plan."id" IS DISTINCT FROM NEW."approvalId" OR plan."action"<>'APPROVE_PLAN'
    OR NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId")
  THEN RAISE EXCEPTION 'Current approved plan and open case owner required'; END IF;
  IF NEW."snapshot"->>'evidenceDigest' IS DISTINCT FROM NEW."evidenceDigest"
    OR NEW."snapshot"->>'comparisonId' IS DISTINCT FROM NEW."comparisonId"::text
    OR NEW."snapshot"->>'ordinal' IS DISTINCT FROM NEW."rowOrdinal"::text
    OR NEW."snapshot"->>'caseEventId' IS DISTINCT FROM NEW."caseEventId"::text
    OR NEW."snapshot"->>'approvalId' IS DISTINCT FROM NEW."approvalId"::text
    OR NEW."snapshot"->>'connectionId' IS DISTINCT FROM s."connectionId"::text
    OR NEW."snapshot"->>'customerAccountId' IS DISTINCT FROM s."customerAccountId"::text
    OR NEW."snapshot"->>'strategy' IS DISTINCT FROM NEW."strategy"
    OR NEW."snapshot"->'executionEnabled' IS DISTINCT FROM 'false'::jsonb
    OR NEW."snapshot"->'ledgerMutation' IS DISTINCT FROM 'false'::jsonb
    OR NEW."snapshot"->'providerRequestsMade' IS DISTINCT FROM 'false'::jsonb
  THEN RAISE EXCEPTION 'Invalid simulation evidence'; END IF;
  IF EXISTS (SELECT 1 FROM "CommercialAccountingCorrectionRehearsal" r LEFT JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"
    WHERE r."comparisonId"=s."id" AND r."rowOrdinal"=NEW."rowOrdinal" AND d."id" IS NULL)
  THEN RAISE EXCEPTION 'Prior correction simulation awaits independent review'; END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingCorrectionRehearsal_guard" BEFORE INSERT ON "CommercialAccountingCorrectionRehearsal"
  FOR EACH ROW EXECUTE FUNCTION enforce_accounting_correction_rehearsal();

CREATE FUNCTION enforce_accounting_rehearsal_decision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "CommercialAccountingCorrectionRehearsal"%ROWTYPE; s "CommercialAccountingStatementComparison"%ROWTYPE;
BEGIN
  SELECT * INTO r FROM "CommercialAccountingCorrectionRehearsal" WHERE "id"=NEW."rehearsalId";
  IF NOT FOUND THEN RAISE EXCEPTION 'Correction rehearsal required'; END IF;
  SELECT * INTO s FROM "CommercialAccountingStatementComparison" WHERE "id"=r."comparisonId";
  PERFORM 1 FROM "CustomerAccount" WHERE "id"=s."customerAccountId" FOR UPDATE;
  IF NEW."evidenceDigest"<>r."evidenceDigest" OR NEW."actorIdentityId"=r."actorIdentityId"
    OR NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId")
  THEN RAISE EXCEPTION 'Independent simulation reviewer required'; END IF;
  IF NEW."decision"='ACKNOWLEDGE_SIMULATION' AND (
    NOT EXISTS (SELECT 1 FROM "CommercialAccountingExceptionCaseEvent" e WHERE e."id"=r."caseEventId" AND e."state"='OPEN' AND accounting_statement_reviewer_active(e."ownerIdentityId",e."ownerMembershipId")
      AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingExceptionCaseEvent" n WHERE n."connectionId"=e."connectionId" AND n."sourceKind"=e."sourceKind"
        AND n."sourceId"=e."sourceId" AND n."rowOrdinal"=e."rowOrdinal" AND n."sequence">e."sequence"))
    OR NOT EXISTS (SELECT 1 FROM "CommercialAccountingStatementReview" p WHERE p."id"=r."approvalId" AND p."action"='APPROVE_PLAN'
      AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingStatementReview" n WHERE n."comparisonId"=p."comparisonId" AND n."rowOrdinal"=p."rowOrdinal" AND n."sequence">p."sequence")))
  THEN RAISE EXCEPTION 'Current case and plan approval required'; END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingCorrectionRehearsalDecision_guard" BEFORE INSERT ON "CommercialAccountingCorrectionRehearsalDecision"
  FOR EACH ROW EXECUTE FUNCTION enforce_accounting_rehearsal_decision();

CREATE FUNCTION reject_accounting_case_rehearsal_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Accounting case and simulation history is append-only'; END $$;
CREATE TRIGGER "CommercialAccountingExceptionCaseEvent_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingExceptionCaseEvent"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_case_rehearsal_mutation();
CREATE TRIGGER "CommercialAccountingCorrectionRehearsal_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingCorrectionRehearsal"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_case_rehearsal_mutation();
CREATE TRIGGER "CommercialAccountingCorrectionRehearsalDecision_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingCorrectionRehearsalDecision"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_case_rehearsal_mutation();
