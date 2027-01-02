-- Local remediation evidence only. Original statement, ledger, mappings and external records remain unchanged.
CREATE TABLE "CommercialAccountingRemediationPacket" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
  "customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
  "sourceKind" text NOT NULL CHECK ("sourceKind" IN ('STATEMENT_EXCEPTION','CUSTOMER_EXPORT')),
  "sourceId" uuid NOT NULL,
  "rowOrdinal" integer NOT NULL CHECK ("rowOrdinal" BETWEEN 0 AND 6000),
  "sequence" integer NOT NULL CHECK ("sequence">0),
  "caseEventId" uuid NOT NULL REFERENCES "CommercialAccountingExceptionCaseEvent"("id") ON DELETE RESTRICT,
  "method" text NOT NULL CHECK ("method" IN ('STATEMENT_RECHECK','CORRECTION_HANDOFF','EXPORT_RECOVERY')),
  "followupComparisonId" uuid REFERENCES "CommercialAccountingStatementComparison"("id") ON DELETE RESTRICT,
  "followupOrdinal" integer CHECK ("followupOrdinal" BETWEEN 1 AND 6000),
  "rehearsalId" uuid REFERENCES "CommercialAccountingCorrectionRehearsal"("id") ON DELETE RESTRICT,
  "evidenceDigest" text NOT NULL CHECK ("evidenceDigest" ~ '^[a-f0-9]{64}$'),
  "snapshot" jsonb NOT NULL CHECK (jsonb_typeof("snapshot")='object'),
  "submissionKey" uuid NOT NULL UNIQUE,
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("connectionId","sourceKind","sourceId","rowOrdinal","sequence"),
  CHECK (("sourceKind"='CUSTOMER_EXPORT')=("rowOrdinal"=0)),
  CHECK (("method"='EXPORT_RECOVERY')=("sourceKind"='CUSTOMER_EXPORT')),
  CHECK (("followupComparisonId" IS NULL)=("followupOrdinal" IS NULL)),
  CHECK (("method"='EXPORT_RECOVERY')=("followupComparisonId" IS NULL)),
  CHECK (("method"='CORRECTION_HANDOFF')=("rehearsalId" IS NOT NULL))
);
CREATE INDEX "CommercialAccountingRemediationPacket_customer" ON "CommercialAccountingRemediationPacket" ("connectionId","customerAccountId","sourceKind","sourceId","rowOrdinal","sequence" DESC);
CREATE TABLE "CommercialAccountingRemediationDecision" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "packetId" uuid NOT NULL UNIQUE REFERENCES "CommercialAccountingRemediationPacket"("id") ON DELETE RESTRICT,
  "submissionKey" uuid NOT NULL UNIQUE,
  "evidenceDigest" text NOT NULL CHECK ("evidenceDigest" ~ '^[a-f0-9]{64}$'),
  "decision" text NOT NULL CHECK ("decision" IN ('VERIFY_LOCAL_EVIDENCE','RETURN_FOR_FOLLOWUP','WITHDRAW')),
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Independently computed database fingerprint protects the structural insert guards
-- against stale live records even if application validation is bypassed.
CREATE FUNCTION accounting_remediation_live_digest(c uuid, a uuid, source_kind text, source_id uuid) RETURNS text
LANGUAGE sql STABLE SET timezone='UTC' AS $$
 SELECT encode(digest(jsonb_build_array(
   c,a,source_kind,CASE WHEN source_kind='CUSTOMER_EXPORT' THEN source_id ELSE NULL::uuid END,
   (SELECT to_jsonb(m) FROM "CommercialAccountingCustomerMap" m WHERE m."connectionId"=c AND m."customerAccountId"=a),
   CASE WHEN source_kind='CUSTOMER_EXPORT' THEN jsonb_build_array(
     (SELECT to_jsonb(j) FROM "CommercialAccountingSyncJob" j WHERE j."id"=source_id AND j."connectionId"=c AND j."operation"='CUSTOMER_EXPORT' AND j."sourceKey"=a::text))
   ELSE jsonb_build_array(
     (SELECT jsonb_agg(jsonb_build_array(to_jsonb(m),i."id",i."status",i."currency",i."baseAmountCents") ORDER BY i."id")
        FROM "CommercialAccountingInvoiceMap" m JOIN "CommercialInvoice" i ON i."id"=m."invoiceId" WHERE m."connectionId"=c AND i."customerAccountId"=a),
     (SELECT jsonb_agg(jsonb_build_array(to_jsonb(m),p."id",p."amountCents",i."id",i."status",i."currency",r."id") ORDER BY p."id")
        FROM "CommercialAccountingPaymentMap" m JOIN "CommercialPayment" p ON p."id"=m."paymentId" JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
        LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId"=p."id" WHERE m."connectionId"=c AND i."customerAccountId"=a),
     (SELECT jsonb_agg(jsonb_build_array(to_jsonb(m),p."id",p."amountCents",i."id",i."status",i."currency",r."id") ORDER BY p."id")
        FROM "CommercialAccountingCreditMap" m JOIN "CommercialInvoiceCredit" p ON p."id"=m."creditId" JOIN "CommercialInvoice" i ON i."id"=p."invoiceId"
        LEFT JOIN "CommercialCreditReversal" r ON r."creditId"=p."id" WHERE m."connectionId"=c AND i."customerAccountId"=a))
   END)::text,'sha256'),'hex');
$$;

-- Structural proof: exact open case, current latest complete comparison and matching
-- original transaction identity. Application also hashes live mapping/job facts.
CREATE FUNCTION accounting_remediation_case_current(p "CommercialAccountingRemediationPacket") RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE e "CommercialAccountingExceptionCaseEvent"%ROWTYPE; s "CommercialAccountingStatementComparison"%ROWTYPE;
  f "CommercialAccountingStatementComparison"%ROWTYPE; original jsonb; rechecked jsonb; review_id uuid; review_action text;
BEGIN
  SELECT * INTO e FROM "CommercialAccountingExceptionCaseEvent" WHERE "connectionId"=p."connectionId" AND "customerAccountId"=p."customerAccountId"
    AND "sourceKind"=p."sourceKind" AND "sourceId"=p."sourceId" AND "rowOrdinal"=p."rowOrdinal" ORDER BY "sequence" DESC LIMIT 1;
  IF e."id" IS DISTINCT FROM p."caseEventId" OR e."state"<>'OPEN'
    OR ROW(e."ownerIdentityId",e."ownerMembershipId")<>ROW(p."actorIdentityId",p."actorMembershipId")
    OR NOT accounting_statement_reviewer_active(e."ownerIdentityId",e."ownerMembershipId")
    OR NOT EXISTS(SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=p."connectionId" AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX')
  THEN RETURN false; END IF;
  IF accounting_remediation_live_digest(p."connectionId",p."customerAccountId",p."sourceKind",p."sourceId") IS DISTINCT FROM p."snapshot"->>'liveFactsDigest' THEN RETURN false; END IF;
  IF p."sourceKind"='CUSTOMER_EXPORT' THEN
    RETURN EXISTS(SELECT 1 FROM "CommercialAccountingSyncJob" j JOIN "CommercialAccountingCustomerMap" m
      ON m."connectionId"=j."connectionId" AND m."customerAccountId"=p."customerAccountId"
      WHERE j."id"=p."sourceId" AND j."connectionId"=p."connectionId" AND j."operation"='CUSTOMER_EXPORT'
        AND j."sourceKey"=p."customerAccountId"::text AND j."status"='SUCCEEDED');
  END IF;
  SELECT * INTO s FROM "CommercialAccountingStatementComparison" WHERE "id"=p."sourceId" AND "connectionId"=p."connectionId" AND "customerAccountId"=p."customerAccountId";
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO f FROM "CommercialAccountingStatementComparison" WHERE "connectionId"=p."connectionId" AND "customerAccountId"=p."customerAccountId" ORDER BY "recordedAt" DESC,"id" LIMIT 1;
  IF f."id" IS DISTINCT FROM p."followupComparisonId" OR f."recordedAt"<=s."recordedAt" OR f."coverage"<>'COMPLETE_MAPPED_CUSTOMER'
    OR f."exceptionCount"<>0 OR f."result"->>'mappingDigest' IS DISTINCT FROM p."snapshot"->>'mappingDigest' OR f."result"->>'mappingDigest' IS NULL
  THEN RETURN false; END IF;
  original:=s."result"->'rows'->(p."rowOrdinal"-1);
  rechecked:=f."result"->'rows'->(p."followupOrdinal"-1);
  IF original IS NULL OR rechecked IS NULL OR COALESCE(jsonb_array_length(original->'flags'),0)=0
    OR rechecked->>'referenceDigest' IS DISTINCT FROM original->>'referenceDigest'
    OR rechecked->>'kind' IS DISTINCT FROM original->>'kind'
    OR (SELECT count(*) FROM jsonb_array_elements(f."result"->'rows') r(item)
        WHERE r.item->>'referenceDigest'=original->>'referenceDigest' AND r.item->>'kind'=original->>'kind')<>1
    OR COALESCE(jsonb_array_length(rechecked->'flags'),-1)<>0
    OR rechecked->>'sourceLine' IS NULL OR rechecked->>'localRecordId' IS NULL OR rechecked->>'invoiceId' IS NULL
    OR rechecked->>'localStatus' IS DISTINCT FROM 'ISSUED'
    OR rechecked->>'sourceCents' IS NULL OR rechecked->>'sourceCents' IS DISTINCT FROM rechecked->>'localCents'
    OR rechecked->>'sourceCurrency' IS NULL OR rechecked->>'sourceCurrency' IS DISTINCT FROM rechecked->>'localCurrency'
    OR (original->>'localRecordId' IS NOT NULL AND original->>'localRecordId' IS DISTINCT FROM rechecked->>'localRecordId')
    OR (original->>'invoiceId' IS NOT NULL AND original->>'invoiceId' IS DISTINCT FROM rechecked->>'invoiceId')
  THEN RETURN false; END IF;
  SELECT "id","action" INTO review_id,review_action FROM "CommercialAccountingStatementReview" WHERE "comparisonId"=s."id" AND "rowOrdinal"=p."rowOrdinal" ORDER BY "sequence" DESC LIMIT 1;
  IF review_id::text IS DISTINCT FROM p."snapshot"->>'sourceReviewId' OR review_action='PROPOSE_PLAN' THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM "CommercialAccountingCorrectionRehearsal" r LEFT JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"
      WHERE r."comparisonId"=s."id" AND r."rowOrdinal"=p."rowOrdinal" AND d."id" IS NULL) THEN RETURN false; END IF;
  IF p."method"='CORRECTION_HANDOFF' AND NOT EXISTS(
    SELECT 1 FROM "CommercialAccountingCorrectionRehearsal" r JOIN "CommercialAccountingCorrectionRehearsalDecision" d ON d."rehearsalId"=r."id"
    WHERE r."id"=p."rehearsalId" AND r."comparisonId"=s."id" AND r."rowOrdinal"=p."rowOrdinal" AND r."caseEventId"=p."caseEventId"
      AND r."approvalId"=review_id AND d."decision"='ACKNOWLEDGE_SIMULATION' AND f."recordedAt">d."recordedAt")
  THEN RETURN false; END IF;
  RETURN true;
END $$;

CREATE FUNCTION enforce_accounting_remediation_packet() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "CommercialAccountingRemediationPacket"%ROWTYPE;
BEGIN
  PERFORM 1 FROM "CustomerAccount" WHERE "id"=NEW."customerAccountId" FOR UPDATE;
  SELECT * INTO prior FROM "CommercialAccountingRemediationPacket" WHERE "connectionId"=NEW."connectionId" AND "sourceKind"=NEW."sourceKind"
    AND "sourceId"=NEW."sourceId" AND "rowOrdinal"=NEW."rowOrdinal" ORDER BY "sequence" DESC LIMIT 1;
  IF NEW."sequence"<>COALESCE(prior."sequence",0)+1 OR (prior."id" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingRemediationDecision" WHERE "packetId"=prior."id"))
  THEN RAISE EXCEPTION 'Current remediation revision and prior decision required'; END IF;
  IF prior."id" IS NOT NULL AND prior."evidenceDigest"=NEW."evidenceDigest" AND EXISTS(
    SELECT 1 FROM "CommercialAccountingRemediationDecision" WHERE "packetId"=prior."id" AND "decision"='VERIFY_LOCAL_EVIDENCE')
  THEN RAISE EXCEPTION 'Identical remediation evidence already verified'; END IF;
  IF NOT accounting_remediation_case_current(NEW) THEN RAISE EXCEPTION 'Current assigned case and exact successful local recheck required'; END IF;
  IF NEW."snapshot"->>'evidenceDigest' IS DISTINCT FROM NEW."evidenceDigest"
    OR NEW."snapshot"->>'connectionId' IS DISTINCT FROM NEW."connectionId"::text
    OR NEW."snapshot"->>'customerAccountId' IS DISTINCT FROM NEW."customerAccountId"::text
    OR NEW."snapshot"->>'sourceKind' IS DISTINCT FROM NEW."sourceKind"
    OR NEW."snapshot"->>'sourceId' IS DISTINCT FROM NEW."sourceId"::text
    OR NEW."snapshot"->>'ordinal' IS DISTINCT FROM NEW."rowOrdinal"::text
    OR NEW."snapshot"->>'caseEventId' IS DISTINCT FROM NEW."caseEventId"::text
    OR NEW."snapshot"->>'method' IS DISTINCT FROM NEW."method"
    OR NEW."snapshot"->>'followupComparisonId' IS DISTINCT FROM NEW."followupComparisonId"::text
    OR NEW."snapshot"->>'followupOrdinal' IS DISTINCT FROM NEW."followupOrdinal"::text
    OR NEW."snapshot"->>'rehearsalId' IS DISTINCT FROM NEW."rehearsalId"::text
    OR NEW."snapshot"->'ready' IS DISTINCT FROM 'true'::jsonb
    OR NEW."snapshot"->'ledgerMutation' IS DISTINCT FROM 'false'::jsonb
    OR NEW."snapshot"->'providerRequestsMade' IS DISTINCT FROM 'false'::jsonb
    OR NEW."snapshot"->'providerVerified' IS DISTINCT FROM 'false'::jsonb
  THEN RAISE EXCEPTION 'Invalid non-executing remediation evidence'; END IF;
  NEW."recordedAt":=CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingRemediationPacket_guard" BEFORE INSERT ON "CommercialAccountingRemediationPacket" FOR EACH ROW EXECUTE FUNCTION enforce_accounting_remediation_packet();
CREATE FUNCTION enforce_accounting_remediation_decision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "CommercialAccountingRemediationPacket"%ROWTYPE;
BEGIN
  SELECT * INTO p FROM "CommercialAccountingRemediationPacket" WHERE "id"=NEW."packetId";
  IF NOT FOUND THEN RAISE EXCEPTION 'Remediation packet required'; END IF;
  PERFORM 1 FROM "CustomerAccount" WHERE "id"=p."customerAccountId" FOR UPDATE;
  IF NEW."evidenceDigest"<>p."evidenceDigest" OR NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId")
    OR ((NEW."decision"='WITHDRAW')<>(NEW."actorIdentityId"=p."actorIdentityId"))
    OR (NEW."decision"='WITHDRAW' AND NEW."actorMembershipId"<>p."actorMembershipId")
    OR (NEW."decision"='VERIFY_LOCAL_EVIDENCE' AND NOT accounting_remediation_case_current(p))
  THEN RAISE EXCEPTION 'Current evidence and eligible independent reviewer required'; END IF;
  NEW."recordedAt":=CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingRemediationDecision_guard" BEFORE INSERT ON "CommercialAccountingRemediationDecision" FOR EACH ROW EXECUTE FUNCTION enforce_accounting_remediation_decision();
CREATE FUNCTION prevent_accounting_case_pending_remediation_ack() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."action"='ACKNOWLEDGE' AND EXISTS (
   SELECT 1 FROM "CommercialAccountingRemediationPacket" p LEFT JOIN "CommercialAccountingRemediationDecision" d ON d."packetId"=p."id"
   WHERE p."connectionId"=NEW."connectionId" AND p."customerAccountId"=NEW."customerAccountId" AND p."sourceKind"=NEW."sourceKind"
     AND p."sourceId"=NEW."sourceId" AND p."rowOrdinal"=NEW."rowOrdinal" AND d."id" IS NULL)
 THEN RAISE EXCEPTION 'Pending remediation packet requires a decision'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingExceptionCaseEvent_remediation_guard" BEFORE INSERT ON "CommercialAccountingExceptionCaseEvent"
  FOR EACH ROW EXECUTE FUNCTION prevent_accounting_case_pending_remediation_ack();
CREATE TRIGGER "CommercialAccountingRemediationPacket_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingRemediationPacket"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_case_rehearsal_mutation();
CREATE TRIGGER "CommercialAccountingRemediationDecision_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingRemediationDecision"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_case_rehearsal_mutation();

CREATE FUNCTION prevent_simulation_during_remediation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM "CommercialAccountingRemediationPacket" p LEFT JOIN "CommercialAccountingRemediationDecision" d ON d."packetId"=p."id"
   WHERE p."sourceKind"='STATEMENT_EXCEPTION' AND p."sourceId"=NEW."comparisonId" AND p."rowOrdinal"=NEW."rowOrdinal"
     AND (d."id" IS NULL OR (p."caseEventId"=NEW."caseEventId" AND d."decision"='VERIFY_LOCAL_EVIDENCE')))
 THEN RAISE EXCEPTION 'Complete pending remediation or reopen follow-up before another simulation'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingCorrectionRehearsal_remediation_guard" BEFORE INSERT ON "CommercialAccountingCorrectionRehearsal"
  FOR EACH ROW EXECUTE FUNCTION prevent_simulation_during_remediation();
