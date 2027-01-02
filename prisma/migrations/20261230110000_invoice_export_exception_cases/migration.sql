-- Extend existing sandbox case tracking and independent local verification to invoice exports.
-- No job execution, provider requests, ledger changes or rewriting of historical evidence.
CREATE VIEW "CommercialAccountingInvoiceExportCaseSource" AS
SELECT j."id" AS "jobId",j."connectionId",i."customerAccountId",i."id" AS "invoiceId",
  i."invoiceNumber"::text AS "invoiceNumber",j."status",j."updatedAt",j."leaseExpiresAt",j."attemptCount",
  array_remove(ARRAY[
    CASE WHEN j."status" IN ('FAILED','REVIEW_REQUIRED') THEN 'INVOICE_EXPORT_NEEDS_REVIEW' END,
    CASE WHEN j."status"='PROCESSING' AND j."leaseExpiresAt"<=CURRENT_TIMESTAMP THEN 'INVOICE_EXPORT_LEASE_EXPIRED' END,
    CASE WHEN j."status"='SUCCEEDED' AND im."invoiceId" IS NULL THEN 'INVOICE_EXPORT_SUCCESS_WITHOUT_MAPPING' END,
    CASE WHEN j."status"='SUCCEEDED' AND cm."customerAccountId" IS NULL THEN 'INVOICE_EXPORT_CUSTOMER_MAPPING_MISSING' END,
    CASE WHEN j."status"='SUCCEEDED' AND i."status"<>'ISSUED' THEN 'INVOICE_EXPORT_NON_ISSUED_INVOICE' END
  ],NULL) AS flags
FROM "CommercialAccountingSyncJob" j
JOIN "CommercialAccountingConnection" c ON c."id"=j."connectionId" AND c."provider"='QUICKBOOKS_ONLINE' AND c."environment"='SANDBOX'
JOIN "CommercialInvoice" i ON i."id"::text=j."sourceKey"
LEFT JOIN "CommercialAccountingInvoiceMap" im ON im."connectionId"=j."connectionId" AND im."invoiceId"=i."id"
LEFT JOIN "CommercialAccountingCustomerMap" cm ON cm."connectionId"=j."connectionId" AND cm."customerAccountId"=i."customerAccountId"
WHERE j."operation"='INVOICE_EXPORT';

-- The original check constraints were unnamed; replace only the source-kind checks.
DO $$
DECLARE t regclass; item record; removed integer;
BEGIN
  FOREACH t IN ARRAY ARRAY['"CommercialAccountingExceptionCaseEvent"'::regclass,'"CommercialAccountingRemediationPacket"'::regclass] LOOP
    removed:=0;
    FOR item IN SELECT conname FROM pg_constraint WHERE conrelid=t AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%"sourceKind"%' LOOP
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',t,item.conname);
      removed:=removed+1;
    END LOOP;
    IF removed<>(CASE WHEN t='"CommercialAccountingExceptionCaseEvent"'::regclass THEN 2 ELSE 3 END)
      THEN RAISE EXCEPTION 'Unexpected prior accounting source-kind constraints on %',t; END IF;
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT accounting_case_source_kind CHECK ("sourceKind" IN (''STATEMENT_EXCEPTION'',''CUSTOMER_EXPORT'',''INVOICE_EXPORT'')), ADD CONSTRAINT accounting_case_source_ordinal CHECK (("sourceKind"<>''STATEMENT_EXCEPTION'')=("rowOrdinal"=0))',t);
  END LOOP;
END $$;
ALTER TABLE "CommercialAccountingRemediationPacket" ADD CONSTRAINT accounting_case_source_method
  CHECK (("method"='EXPORT_RECOVERY')=("sourceKind"<>'STATEMENT_EXCEPTION'));

CREATE OR REPLACE FUNCTION enforce_accounting_exception_case_event() RETURNS trigger LANGUAGE plpgsql AS $$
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
  ELSIF NEW."sourceKind"='INVOICE_EXPORT' THEN
    SELECT cardinality(v.flags)>0 INTO current_exception
    FROM "CommercialAccountingInvoiceExportCaseSource" v WHERE v."jobId"=NEW."sourceId"
      AND v."connectionId"=NEW."connectionId" AND v."customerAccountId"=NEW."customerAccountId";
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

CREATE OR REPLACE FUNCTION accounting_remediation_live_digest(c uuid, a uuid, source_kind text, source_id uuid) RETURNS text
LANGUAGE sql STABLE SET timezone='UTC' AS $$
 SELECT encode(digest(jsonb_build_array(
   c,a,source_kind,CASE WHEN source_kind IN ('CUSTOMER_EXPORT','INVOICE_EXPORT') THEN source_id ELSE NULL::uuid END,
   (SELECT to_jsonb(m) FROM "CommercialAccountingCustomerMap" m WHERE m."connectionId"=c AND m."customerAccountId"=a),
   CASE WHEN source_kind='CUSTOMER_EXPORT' THEN jsonb_build_array(
     (SELECT to_jsonb(j) FROM "CommercialAccountingSyncJob" j WHERE j."id"=source_id AND j."connectionId"=c AND j."operation"='CUSTOMER_EXPORT' AND j."sourceKey"=a::text))
   WHEN source_kind='INVOICE_EXPORT' THEN jsonb_build_array(
     (SELECT jsonb_build_array(to_jsonb(j),i."id",i."status",i."currency",i."baseAmountCents",to_jsonb(m))
        FROM "CommercialAccountingSyncJob" j JOIN "CommercialInvoice" i ON i."id"::text=j."sourceKey"
        LEFT JOIN "CommercialAccountingInvoiceMap" m ON m."connectionId"=j."connectionId" AND m."invoiceId"=i."id"
        WHERE j."id"=source_id AND j."connectionId"=c AND j."operation"='INVOICE_EXPORT' AND i."customerAccountId"=a))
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

CREATE OR REPLACE FUNCTION accounting_remediation_case_current(p "CommercialAccountingRemediationPacket") RETURNS boolean LANGUAGE plpgsql AS $$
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
  ELSIF p."sourceKind"='INVOICE_EXPORT' THEN
    RETURN EXISTS(SELECT 1 FROM "CommercialAccountingInvoiceExportCaseSource" v WHERE v."jobId"=p."sourceId"
      AND v."connectionId"=p."connectionId" AND v."customerAccountId"=p."customerAccountId"
      AND v."status"='SUCCEEDED' AND cardinality(v.flags)=0);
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
