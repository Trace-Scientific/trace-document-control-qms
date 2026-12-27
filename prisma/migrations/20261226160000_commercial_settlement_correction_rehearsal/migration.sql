-- Only isolated synthetic tagged commercial payments can use this correction
-- rail. No external refund, dispute submission, payout, or notification call.
INSERT INTO "PlatformPermission" ("id","key","description") VALUES
 (gen_random_uuid(),'platform.billing.settlement.rehearse.correction.observe','Record isolated synthetic refund, dispute or correction evidence'),
 (gen_random_uuid(),'platform.billing.settlement.rehearse.correction.review','Independently review current synthetic correction revision'),
 (gen_random_uuid(),'platform.billing.settlement.rehearse.correction.execute','Exercise a separately approved full synthetic ledger reversal'),
 (gen_random_uuid(),'platform.billing.settlement.rehearse.report','Read and audit isolated synthetic commercial reconciliation reports')
 ON CONFLICT ("key") DO NOTHING;
CREATE TABLE "CommercialSettlementRehearsalCorrectionEvent" (
 "id" uuid PRIMARY KEY, "evidenceId" uuid NOT NULL REFERENCES "CommercialSettlementRehearsalPosting"("evidenceId") ON DELETE RESTRICT,
 "effectKey" uuid NOT NULL, "eventKind" text NOT NULL CHECK ("eventKind" IN ('REFUND_PENDING','REFUND_SUCCEEDED','REFUND_FAILED','DISPUTE_OPEN','DISPUTE_LOST','DISPUTE_WON','MANUAL_CORRECTION')),
 "amountCents" integer NOT NULL CHECK ("amountCents">0), "currency" text NOT NULL CHECK ("currency"='USD'),
 "observerIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "observerMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "source" text NOT NULL DEFAULT 'ISOLATED_SYNTHETIC_CORRECTION' CHECK ("source"='ISOLATED_SYNTHETIC_CORRECTION'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE ("effectKey","eventKind")
);
CREATE INDEX "CommercialSettlementRehearsalCorrectionEvent_evidence_idx" ON "CommercialSettlementRehearsalCorrectionEvent" ("evidenceId","createdAt","id");
CREATE TABLE "CommercialSettlementRehearsalCorrectionReview" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "evidenceId" uuid NOT NULL REFERENCES "CommercialSettlementRehearsalPosting"("evidenceId") ON DELETE RESTRICT,
 "revision" text NOT NULL CHECK ("revision"~'^[a-f0-9]{64}$'),
 "reviewedState" text NOT NULL CHECK ("reviewedState" IN ('READY_FULL_REVERSAL','HELD_PENDING_OR_NONLOSS','HELD_MULTIPLE_EFFECTS','HELD_CONFLICT','HELD_PARTIAL','HELD_LEDGER_OR_ACCOUNTING','HELD_EVIDENCE_AUDIT','REVERSED_WITH_LATE_EVIDENCE')),
 "decision" text NOT NULL CHECK ("decision" IN ('APPROVE_FULL_SYNTHETIC_REVERSAL','ACKNOWLEDGE_EXCEPTION_NO_EXECUTION')),
 "reviewerIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "reviewerMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE ("evidenceId","revision"),
 CHECK (("reviewedState"='READY_FULL_REVERSAL')=("decision"='APPROVE_FULL_SYNTHETIC_REVERSAL'))
);
CREATE INDEX "CommercialSettlementRehearsalCorrectionReview_evidence_idx" ON "CommercialSettlementRehearsalCorrectionReview" ("evidenceId","createdAt" DESC,"id" DESC);
-- Reservation and the exact compensating ledger row are one transaction.
-- The deferred FK and audit constraint refuse incomplete/direct postings.
CREATE TABLE "CommercialSettlementRehearsalCorrectionExecution" (
 "evidenceId" uuid PRIMARY KEY REFERENCES "CommercialSettlementRehearsalPosting"("evidenceId") ON DELETE RESTRICT,
 "reviewId" uuid NOT NULL UNIQUE REFERENCES "CommercialSettlementRehearsalCorrectionReview"("id") ON DELETE RESTRICT,
 "reversalId" uuid NOT NULL UNIQUE REFERENCES "CommercialPaymentReversal"("id") ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
 "revision" text NOT NULL CHECK ("revision"~'^[a-f0-9]{64}$'),
 "observationDigest" text NOT NULL CHECK ("observationDigest"~'^[a-f0-9]{64}$'),
 "executorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "executorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION commercial_rehearsal_correction_snapshot(evidence uuid, account uuid, invoice uuid)
 RETURNS TABLE("revision" text,"observationDigest" text,"state" text,"remainingCents" bigint,"originalAmountCents" integer,"eventCount" integer,"effectCount" integer,"paymentReversed" boolean,"accountingConflict" boolean)
 LANGUAGE plpgsql SET timezone='UTC' AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; p "CommercialSettlementRehearsalPosting"; x "CommercialSettlementRehearsalCorrectionExecution";
 closeout record; events jsonb; event_digest text; state_value text; n integer; effects integer; amounts integer; families integer; terminal_count integer; eligible_count integer; amount integer; audit_bad boolean; late_pending boolean;
BEGIN
 IF NOT commercial_rehearsal_invoice(invoice,account) THEN RETURN; END IF;
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=evidence AND "invoiceId"=invoice AND "customerAccountId"=account;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO p FROM "CommercialSettlementRehearsalPosting" WHERE "evidenceId"=evidence;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO closeout FROM commercial_rehearsal_closeout_snapshot(evidence,account,invoice);
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO x FROM "CommercialSettlementRehearsalCorrectionExecution" WHERE "evidenceId"=evidence;
 SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c."createdAt",c."id"),'[]'::jsonb),count(*)::int,count(DISTINCT c."effectKey")::int,count(DISTINCT c."amountCents")::int,
 count(DISTINCT split_part(c."eventKind",'_',1))::int,count(*) FILTER (WHERE c."eventKind" NOT IN ('REFUND_PENDING','DISPUTE_OPEN'))::int,
 count(*) FILTER (WHERE c."eventKind" IN ('REFUND_SUCCEEDED','DISPUTE_LOST','MANUAL_CORRECTION'))::int,min(c."amountCents")
 INTO events,n,effects,amounts,families,terminal_count,eligible_count,amount FROM "CommercialSettlementRehearsalCorrectionEvent" c WHERE c."evidenceId"=evidence;
 event_digest:=encode(digest(events::text,'sha256'),'hex');
 SELECT EXISTS(SELECT 1 FROM "CommercialSettlementRehearsalCorrectionEvent" c WHERE c."evidenceId"=evidence AND
   (SELECT count(*) FROM "PlatformAuditEvent" a WHERE a."entityType"='CommercialSettlementRehearsalCorrectionEvent' AND a."entityId"=c."id" AND a."action"='invoice.payment.synthetic-correction.observed' AND a."actorIdentityId"=c."observerIdentityId" AND a."actorMembershipId"=c."observerMembershipId" AND a."metadata"->>'evidenceId'=evidence::text AND a."metadata"->>'eventKind'=c."eventKind")<>1) INTO audit_bad;
 SELECT EXISTS(SELECT 1 FROM "CommercialSettlementRehearsalCorrectionEvent" earlier JOIN "CommercialSettlementRehearsalCorrectionEvent" later ON later."effectKey"=earlier."effectKey" AND later."evidenceId"=earlier."evidenceId" WHERE earlier."evidenceId"=evidence AND earlier."eventKind" NOT IN ('REFUND_PENDING','DISPUTE_OPEN') AND later."eventKind" IN ('REFUND_PENDING','DISPUTE_OPEN') AND ROW(later."createdAt",later."id")>ROW(earlier."createdAt",earlier."id")) INTO late_pending;
 state_value:=CASE
  WHEN closeout."paymentReversed" THEN CASE WHEN x."evidenceId" IS NOT NULL AND x."observationDigest"=event_digest AND NOT audit_bad THEN 'REVERSED_SYNTHETIC' ELSE 'REVERSED_WITH_LATE_EVIDENCE' END
  WHEN n=0 THEN 'NO_EVIDENCE'
  WHEN audit_bad OR closeout."state"='HELD_AUDIT_MISMATCH' THEN 'HELD_EVIDENCE_AUDIT'
  WHEN closeout."state" IN ('HELD_LEDGER_CHANGED','HELD_ACCOUNTING_CONFLICT') OR closeout."remainingCents"<>0 THEN 'HELD_LEDGER_OR_ACCOUNTING'
  WHEN effects<>1 THEN 'HELD_MULTIPLE_EFFECTS'
  WHEN amounts<>1 OR families<>1 OR terminal_count>1 OR late_pending THEN 'HELD_CONFLICT'
  WHEN amount<>e."amountCents" THEN 'HELD_PARTIAL'
  WHEN eligible_count<>1 OR terminal_count<>1 THEN 'HELD_PENDING_OR_NONLOSS'
  ELSE 'READY_FULL_REVERSAL' END;
 RETURN QUERY SELECT encode(digest(jsonb_build_object('schema','commercial-correction-v1','closeout',closeout."revision",'events',event_digest,'auditBad',audit_bad,'state',state_value,'execution',to_jsonb(x))::text,'sha256'),'hex'), event_digest,state_value,closeout."remainingCents",e."amountCents",n,effects,closeout."paymentReversed",closeout."accountingConflict";
END $$;
CREATE FUNCTION commercial_rehearsal_correction_independent(evidence uuid, account uuid, identity uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT commercial_rehearsal_database() AND EXISTS(SELECT 1 FROM "CommercialSettlementRehearsalEvidence" e JOIN "CommercialSettlementRehearsalPosting" p ON p."evidenceId"=e."id" WHERE e."id"=evidence AND e."customerAccountId"=account AND p."posterIdentityId"<>identity)
 AND NOT EXISTS(SELECT 1 FROM "CommercialSettlementRehearsalCorrectionEvent" c WHERE c."evidenceId"=evidence AND c."observerIdentityId"=identity);
$$;
CREATE FUNCTION guard_commercial_rehearsal_correction_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; p "CommercialSettlementRehearsalPosting";
BEGIN
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=NEW."evidenceId";
 SELECT * INTO p FROM "CommercialSettlementRehearsalPosting" WHERE "evidenceId"=NEW."evidenceId";
 IF e."id" IS NULL OR p."evidenceId" IS NULL OR NOT commercial_rehearsal_invoice(e."invoiceId",e."customerAccountId") OR NOT commercial_rehearsal_actor(e."customerAccountId",NEW."observerIdentityId",NEW."observerMembershipId",'platform.billing.settlement.rehearse.correction.observe') OR NEW."observerIdentityId"=p."posterIdentityId" OR NEW."amountCents">e."amountCents" THEN RAISE EXCEPTION 'Scoped synthetic correction observation required'; END IF;
 -- Serialize a synthetic effect identity across all fixture invoices.
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW."effectKey"::text,814726));
 IF EXISTS(SELECT 1 FROM "CommercialSettlementRehearsalCorrectionEvent" c WHERE c."effectKey"=NEW."effectKey" AND c."evidenceId"<>NEW."evidenceId") THEN RAISE EXCEPTION 'Synthetic effect belongs to another posting'; END IF;
 -- Server-derived chronology; never accept a fabricated evidence timestamp.
 NEW."createdAt":=clock_timestamp();
 RETURN NEW;
END $$;
CREATE FUNCTION guard_commercial_rehearsal_correction_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; snap record;
BEGIN
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=NEW."evidenceId";
 IF NOT FOUND OR NOT commercial_rehearsal_invoice(e."invoiceId",e."customerAccountId") OR NOT commercial_rehearsal_actor(e."customerAccountId",NEW."reviewerIdentityId",NEW."reviewerMembershipId",'platform.billing.settlement.rehearse.correction.review') OR NOT commercial_rehearsal_correction_independent(e."id",e."customerAccountId",NEW."reviewerIdentityId") THEN RAISE EXCEPTION 'Independent synthetic correction reviewer required'; END IF;
 SELECT * INTO snap FROM commercial_rehearsal_correction_snapshot(e."id",e."customerAccountId",e."invoiceId");
 IF NOT FOUND OR snap."revision"<>NEW."revision" OR snap."state"<>NEW."reviewedState" THEN RAISE EXCEPTION 'Exact current correction revision required'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION guard_commercial_rehearsal_correction_execution() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; r "CommercialSettlementRehearsalCorrectionReview"; snap record; c record;
BEGIN
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=NEW."evidenceId";
 SELECT * INTO r FROM "CommercialSettlementRehearsalCorrectionReview" WHERE "id"=NEW."reviewId" AND "evidenceId"=NEW."evidenceId";
 IF e."id" IS NULL OR r."id" IS NULL OR NOT commercial_rehearsal_invoice(e."invoiceId",e."customerAccountId") OR NOT commercial_rehearsal_actor(e."customerAccountId",NEW."executorIdentityId",NEW."executorMembershipId",'platform.billing.settlement.rehearse.correction.execute') OR NOT commercial_rehearsal_actor(e."customerAccountId",r."reviewerIdentityId",r."reviewerMembershipId",'platform.billing.settlement.rehearse.correction.review') OR NEW."executorIdentityId"=r."reviewerIdentityId" OR NOT commercial_rehearsal_correction_independent(e."id",e."customerAccountId",NEW."executorIdentityId") OR NOT commercial_rehearsal_correction_independent(e."id",e."customerAccountId",r."reviewerIdentityId") OR r."decision"<>'APPROVE_FULL_SYNTHETIC_REVERSAL' OR r."revision"<>NEW."revision" THEN RAISE EXCEPTION 'Independent current synthetic correction authorizations required'; END IF;
 FOR c IN SELECT "observerIdentityId","observerMembershipId" FROM "CommercialSettlementRehearsalCorrectionEvent" WHERE "evidenceId"=e."id" LOOP
  IF NOT commercial_rehearsal_actor(e."customerAccountId",c."observerIdentityId",c."observerMembershipId",'platform.billing.settlement.rehearse.correction.observe') THEN RAISE EXCEPTION 'Correction observer no longer authorized'; END IF;
 END LOOP;
 SELECT * INTO snap FROM commercial_rehearsal_correction_snapshot(e."id",e."customerAccountId",e."invoiceId");
 IF NOT FOUND OR snap."state"<>'READY_FULL_REVERSAL' OR snap."revision"<>NEW."revision" OR snap."observationDigest"<>NEW."observationDigest" THEN RAISE EXCEPTION 'Current exact full reversal required'; END IF;
 RETURN NEW;
END $$;
-- Ordinary historical payment reversal is unchanged for untagged payments.
-- Tagged synthetic payments may no longer be directly reversed outside the
-- newly guarded atomic correction path, including by raw SQL in a fixture.
CREATE FUNCTION guard_commercial_rehearsal_tagged_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "CommercialPayment"; x "CommercialSettlementRehearsalCorrectionExecution";
BEGIN
 SELECT * INTO p FROM "CommercialPayment" WHERE "id"=NEW."paymentId";
 IF NOT FOUND OR left(p."reference",28)<>'synthetic-online-settlement:' THEN RETURN NEW; END IF;
 IF NOT commercial_rehearsal_database() THEN RAISE EXCEPTION 'Synthetic tagged reversal is disabled outside isolated database'; END IF;
 SELECT c.* INTO x FROM "CommercialSettlementRehearsalCorrectionExecution" c JOIN "CommercialSettlementRehearsalPosting" s ON s."evidenceId"=c."evidenceId" WHERE c."reversalId"=NEW."id" AND s."paymentId"=NEW."paymentId";
 IF NOT FOUND OR NEW."createdByIdentityId"<>x."executorIdentityId" OR NEW."reason"<>'Synthetic commercial settlement correction' THEN RAISE EXCEPTION 'Exact independent synthetic correction execution required'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION require_commercial_rehearsal_correction_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE entity uuid; entity_type text; action_key text; identity uuid; membership uuid; expected_evidence uuid; exact_meta jsonb;
BEGIN
 IF TG_TABLE_NAME='CommercialSettlementRehearsalCorrectionEvent' THEN
  entity:=NEW."id"; entity_type:=TG_TABLE_NAME; action_key:='invoice.payment.synthetic-correction.observed'; identity:=NEW."observerIdentityId"; membership:=NEW."observerMembershipId"; expected_evidence:=NEW."evidenceId";exact_meta:=jsonb_build_object('eventKind',NEW."eventKind",'effectKey',NEW."effectKey"::text,'amountCents',NEW."amountCents");
 ELSIF TG_TABLE_NAME='CommercialSettlementRehearsalCorrectionReview' THEN
  entity:=NEW."id"; entity_type:=TG_TABLE_NAME; action_key:='invoice.payment.synthetic-correction.reviewed'; identity:=NEW."reviewerIdentityId"; membership:=NEW."reviewerMembershipId"; expected_evidence:=NEW."evidenceId";exact_meta:=jsonb_build_object('revision',NEW."revision",'decision',NEW."decision");
 ELSE
  entity:=NEW."reversalId"; entity_type:='CommercialPaymentReversal'; action_key:='invoice.payment.synthetic-correction.reversed'; identity:=NEW."executorIdentityId"; membership:=NEW."executorMembershipId"; expected_evidence:=NEW."evidenceId";exact_meta:=jsonb_build_object('revision',NEW."revision",'reviewId',NEW."reviewId"::text);
  IF NOT EXISTS(SELECT 1 FROM "CommercialPaymentReversal" r JOIN "CommercialSettlementRehearsalPosting" p ON p."evidenceId"=expected_evidence WHERE r."id"=entity AND r."paymentId"=p."paymentId" AND r."createdByIdentityId"=identity AND r."reason"='Synthetic commercial settlement correction') THEN RAISE EXCEPTION 'Atomic exact synthetic ledger reversal required'; END IF;
 END IF;
 IF (SELECT count(*) FROM "PlatformAuditEvent" a WHERE a."entityId"=entity AND a."entityType"=entity_type AND a."action"=action_key AND a."actorIdentityId"=identity AND a."actorMembershipId"=membership AND a."metadata" @> (exact_meta||jsonb_build_object('evidenceId',expected_evidence::text,'executionEnabled',false,'deliveryEnabled',false)))<>1 THEN RAISE EXCEPTION 'Attributable atomic synthetic correction audit required'; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER commercial_rehearsal_correction_event_guard BEFORE INSERT ON "CommercialSettlementRehearsalCorrectionEvent" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_correction_event();
CREATE TRIGGER commercial_rehearsal_correction_review_guard BEFORE INSERT ON "CommercialSettlementRehearsalCorrectionReview" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_correction_review();
CREATE TRIGGER commercial_rehearsal_correction_execution_guard BEFORE INSERT ON "CommercialSettlementRehearsalCorrectionExecution" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_correction_execution();
CREATE TRIGGER commercial_rehearsal_tagged_reversal_guard BEFORE INSERT ON "CommercialPaymentReversal" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_tagged_reversal();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['CommercialSettlementRehearsalCorrectionEvent','CommercialSettlementRehearsalCorrectionReview','CommercialSettlementRehearsalCorrectionExecution'] LOOP
 EXECUTE format('CREATE TRIGGER commercial_rehearsal_correction_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 EXECUTE format('CREATE TRIGGER commercial_rehearsal_correction_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 EXECUTE format('CREATE CONSTRAINT TRIGGER commercial_rehearsal_correction_audit AFTER INSERT ON %I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_commercial_rehearsal_correction_audit()',t);
 END LOOP;
END $$;

-- A new correction event also invalidates a formerly clean closeout, even
-- before a financial reversal. Preserve the exact prior digest when no events
-- exist, and preserve historical reviews without editing them.
ALTER FUNCTION commercial_rehearsal_closeout_snapshot(uuid,uuid,uuid) RENAME TO commercial_rehearsal_closeout_snapshot_v1;
CREATE FUNCTION commercial_rehearsal_closeout_snapshot(evidence uuid, account uuid, invoice uuid)
RETURNS TABLE("revision" text,"state" text,"remainingCents" bigint,"noticeOutcome" text,"noticeDisposition" text,"accountingConflict" boolean,"paymentReversed" boolean)
LANGUAGE plpgsql SET timezone='UTC' AS $$
DECLARE base record; events jsonb; state_value text; revision_value text;
BEGIN
 SELECT * INTO base FROM commercial_rehearsal_closeout_snapshot_v1(evidence,account,invoice);
 IF NOT FOUND THEN RETURN; END IF;
 SELECT jsonb_agg(to_jsonb(c) ORDER BY c."createdAt",c."id") INTO events FROM "CommercialSettlementRehearsalCorrectionEvent" c WHERE c."evidenceId"=evidence;
 state_value:=base."state"; revision_value:=base."revision";
 IF events IS NOT NULL THEN
  IF state_value IN ('REVIEWABLE_SIMULATED_ACCEPTANCE','REVIEWABLE_NOTICE_EXCEPTION') THEN state_value:='HELD_CORRECTION_EVIDENCE'; END IF;
  revision_value:=encode(digest(jsonb_build_object('schema','commercial-closeout-v2','base',base."revision",'corrections',events,'state',state_value)::text,'sha256'),'hex');
 END IF;
 RETURN QUERY SELECT revision_value,state_value,base."remainingCents",base."noticeOutcome",base."noticeDisposition",base."accountingConflict",base."paymentReversed";
END $$;
ALTER TABLE "CommercialSettlementRehearsalCloseout" DROP CONSTRAINT "CommercialSettlementRehearsalCloseout_reviewedState_check";
ALTER TABLE "CommercialSettlementRehearsalCloseout" ADD CONSTRAINT "CommercialSettlementRehearsalCloseout_reviewedState_check" CHECK ("reviewedState" IN ('REVIEWABLE_SIMULATED_ACCEPTANCE','REVIEWABLE_NOTICE_EXCEPTION','HELD_LEDGER_CHANGED','HELD_ACCOUNTING_CONFLICT','HELD_AUDIT_MISMATCH','HELD_CONTACT_CHANGED','HELD_CORRECTION_EVIDENCE'));

-- Prevent even a simulated acceptance of the original receipt once correction
-- evidence exists. No real delivery is or has ever been connected.
ALTER FUNCTION commercial_rehearsal_notice_disposition(uuid) RENAME TO commercial_rehearsal_notice_disposition_v1;
CREATE FUNCTION commercial_rehearsal_notice_disposition(evidence uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE previous text;
BEGIN
 previous:=commercial_rehearsal_notice_disposition_v1(evidence);
 IF previous='READY_NOT_SENT' AND EXISTS(SELECT 1 FROM "CommercialSettlementRehearsalCorrectionEvent" c WHERE c."evidenceId"=evidence) THEN RETURN 'HELD_CORRECTION_EVIDENCE'; END IF;
 RETURN previous;
END $$;
ALTER TABLE "CommercialSettlementRehearsalNoticeOutcome" DROP CONSTRAINT "CommercialSettlementRehearsalNoticeOutcome_outcome_check";
ALTER TABLE "CommercialSettlementRehearsalNoticeOutcome" ADD CONSTRAINT "CommercialSettlementRehearsalNoticeOutcome_outcome_check" CHECK ("outcome" IN ('SIMULATED_ACCEPTED','SIMULATED_FAILED','SIMULATED_UNKNOWN','HELD_CONTACT_CHANGED','HELD_PAYMENT_REVERSED','HELD_CORRECTION_EVIDENCE','SUPPRESSED'));
