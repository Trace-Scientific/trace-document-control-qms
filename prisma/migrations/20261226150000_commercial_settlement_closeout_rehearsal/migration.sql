-- Detached review of the isolated commercial transaction: no execution,
-- notification retry, payout reconciliation, or ordinary application access.
INSERT INTO "PlatformPermission" ("id","key","description") VALUES
 (gen_random_uuid(),'platform.billing.settlement.rehearse.closeout','Independently review isolated commercial ledger and no-delivery notice evidence')
 ON CONFLICT ("key") DO NOTHING;

-- Snapshot the CURRENT ledger and notice facts under the existing fixture lock.
-- Only the opaque revision and synthetic summary leave this function. A review
-- is historical evidence, never authority to act on accounting or send a notice.
CREATE FUNCTION commercial_rehearsal_closeout_snapshot(evidence uuid, account uuid, invoice uuid)
RETURNS TABLE("revision" text,"state" text,"remainingCents" bigint,"noticeOutcome" text,"noticeDisposition" text,"accountingConflict" boolean,"paymentReversed" boolean)
LANGUAGE plpgsql SET timezone = 'UTC' AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; a "CommercialSettlementRehearsalApproval";
 p "CommercialSettlementRehearsalPosting"; n "CommercialSettlementRehearsalNotice"; o "CommercialSettlementRehearsalNoticeOutcome";
 payment "CommercialPayment"; inv "CommercialInvoice"; contact_snapshot record;
 ledger jsonb; accounting jsonb; audits jsonb; balance bigint; reversed boolean; conflict boolean; d text; state_value text; payment_count bigint; credit_count bigint;
BEGIN
 IF NOT commercial_rehearsal_invoice(invoice,account) THEN RETURN; END IF;
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=evidence AND "invoiceId"=invoice AND "customerAccountId"=account;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO a FROM "CommercialSettlementRehearsalApproval" WHERE "evidenceId"=evidence;
 SELECT * INTO p FROM "CommercialSettlementRehearsalPosting" WHERE "evidenceId"=evidence;
 SELECT * INTO n FROM "CommercialSettlementRehearsalNotice" WHERE "evidenceId"=evidence;
 SELECT * INTO o FROM "CommercialSettlementRehearsalNoticeOutcome" WHERE "evidenceId"=evidence;
 IF p."paymentId" IS NULL OR n."evidenceId" IS NULL OR a."evidenceId" IS NULL THEN RETURN; END IF;
 SELECT * INTO payment FROM "CommercialPayment" WHERE "id"=p."paymentId";
 SELECT * INTO inv FROM "CommercialInvoice" WHERE "id"=invoice;
 SELECT * INTO contact_snapshot FROM commercial_rehearsal_notice_snapshot(account);
 d:=commercial_rehearsal_notice_disposition(evidence);
 balance:=commercial_invoice_remaining(invoice);
 SELECT EXISTS(SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."paymentId"=p."paymentId") INTO reversed;
 SELECT count(*) INTO payment_count FROM "CommercialPayment" q WHERE q."invoiceId"=invoice;
 SELECT count(*) INTO credit_count FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=invoice;
 -- Include all immutable financial rows, including reversals, in the digest.
 SELECT jsonb_build_object(
   'payments',(SELECT jsonb_agg(jsonb_build_array(q."id",q."amountCents",r."id") ORDER BY q."id") FROM "CommercialPayment" q LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId"=q."id" WHERE q."invoiceId"=invoice),
   'credits',(SELECT jsonb_agg(jsonb_build_array(c."id",c."amountCents",r."id") ORDER BY c."id") FROM "CommercialInvoiceCredit" c LEFT JOIN "CommercialCreditReversal" r ON r."creditId"=c."id" WHERE c."invoiceId"=invoice)) INTO ledger;
 -- Any invoice accounting map/export history is an exception, even a
 -- cancelled export. The isolated transaction never adopts external records.
 SELECT jsonb_build_object(
   'maps',(SELECT jsonb_agg(jsonb_build_array(m."connectionId",m."externalInvoiceId") ORDER BY m."connectionId") FROM "CommercialAccountingInvoiceMap" m WHERE m."invoiceId"=invoice),
   'jobs',(SELECT jsonb_agg(jsonb_build_array(j."id",j."operation",j."status",j."attemptCount",j."updatedAt") ORDER BY j."id") FROM "CommercialAccountingSyncJob" j WHERE j."sourceKey" IN (invoice::text,p."paymentId"::text) AND j."operation" IN ('INVOICE_EXPORT','INVOICE_RECONCILE','PAYMENT_IMPORT','PAYMENT_RECONCILE')),
   'paymentMaps',(SELECT jsonb_agg(jsonb_build_array(m."connectionId",m."externalPaymentId",m."externalInvoiceId") ORDER BY m."connectionId") FROM "CommercialAccountingPaymentMap" m WHERE m."paymentId"=p."paymentId")) INTO accounting;
 conflict:=accounting->'maps'<>'null'::jsonb OR accounting->'jobs'<>'null'::jsonb OR accounting->'paymentMaps'<>'null'::jsonb;
 -- Audit records must exist exactly once for the posting and any recorded notice.
 SELECT jsonb_build_object(
   'posting',(SELECT jsonb_agg(x."id" ORDER BY x."id") FROM "PlatformAuditEvent" x WHERE x."entityId"=p."paymentId" AND x."entityType"='CommercialPayment' AND x."action"='invoice.payment.synthetic-settlement-rehearsal' AND x."actorIdentityId"=p."posterIdentityId" AND x."actorMembershipId"=p."posterMembershipId" AND x."metadata"->>'evidenceId'=evidence::text AND x."metadata"->>'notificationDelivery'='DISABLED'),
   'notice',(SELECT jsonb_agg(x."id" ORDER BY x."id") FROM "PlatformAuditEvent" x WHERE x."entityId"=evidence AND x."entityType"='CommercialSettlementRehearsalNotice' AND x."action"='invoice.payment.synthetic-notice.disposition' AND x."actorIdentityId"=o."actorIdentityId" AND x."actorMembershipId"=o."actorMembershipId" AND x."metadata"->>'outcome'=o."outcome" AND x."metadata"->>'deliveryEnabled'='false')) INTO audits;
 state_value:=CASE
   WHEN reversed OR balance IS DISTINCT FROM 0::bigint OR payment_count<>1 OR credit_count<>0 OR payment."amountCents" IS DISTINCT FROM e."amountCents" THEN 'HELD_LEDGER_CHANGED'
   WHEN conflict THEN 'HELD_ACCOUNTING_CONFLICT'
   WHEN COALESCE(jsonb_array_length(NULLIF(audits->'posting','null'::jsonb)),0)<>1 OR (o."evidenceId" IS NOT NULL AND COALESCE(jsonb_array_length(NULLIF(audits->'notice','null'::jsonb)),0)<>1) THEN 'HELD_AUDIT_MISMATCH'
   WHEN o."evidenceId" IS NULL THEN 'AWAITING_NOTICE_OUTCOME'
   WHEN d='HELD_CONTACT_CHANGED' THEN 'HELD_CONTACT_CHANGED'
   WHEN d='READY_NOT_SENT' AND o."outcome"='SIMULATED_ACCEPTED' THEN 'REVIEWABLE_SIMULATED_ACCEPTANCE'
   ELSE 'REVIEWABLE_NOTICE_EXCEPTION' END;
 RETURN QUERY SELECT encode(digest(jsonb_build_object('schema','commercial-closeout-v1','evidence',to_jsonb(e),'approval',to_jsonb(a),'posting',to_jsonb(p),'invoice',to_jsonb(inv),'payment',to_jsonb(payment),'notice',to_jsonb(n),'outcome',to_jsonb(o),'contacts',to_jsonb(contact_snapshot),'ledger',ledger,'accounting',accounting,'audits',audits,'balance',balance,'state',state_value,'disposition',d)::text,'sha256'),'hex'),
 state_value,balance,o."outcome",d,conflict,reversed;
END $$;

CREATE TABLE "CommercialSettlementRehearsalCloseout" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "evidenceId" uuid NOT NULL REFERENCES "CommercialSettlementRehearsalPosting"("evidenceId") ON DELETE RESTRICT,
 "revision" text NOT NULL CHECK ("revision"~'^[a-f0-9]{64}$'),
 "reviewedState" text NOT NULL CHECK ("reviewedState" IN ('REVIEWABLE_SIMULATED_ACCEPTANCE','REVIEWABLE_NOTICE_EXCEPTION','HELD_LEDGER_CHANGED','HELD_ACCOUNTING_CONFLICT','HELD_AUDIT_MISMATCH','HELD_CONTACT_CHANGED')),
 "decision" text NOT NULL CHECK ("decision" IN ('REVIEWED_SIMULATED_ACCEPTANCE_ONLY','ACKNOWLEDGED_EXCEPTION_NO_RETRY')),
 "reviewerIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "reviewerMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE ("evidenceId","revision"),
 CHECK (("reviewedState"='REVIEWABLE_SIMULATED_ACCEPTANCE')=("decision"='REVIEWED_SIMULATED_ACCEPTANCE_ONLY'))
);
CREATE INDEX "CommercialSettlementRehearsalCloseout_history_idx" ON "CommercialSettlementRehearsalCloseout" ("evidenceId","createdAt" DESC,"id" DESC);

CREATE FUNCTION guard_commercial_rehearsal_closeout() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; a "CommercialSettlementRehearsalApproval"; p "CommercialSettlementRehearsalPosting"; o "CommercialSettlementRehearsalNoticeOutcome"; snap record;
BEGIN
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=NEW."evidenceId";
 IF NOT FOUND OR NOT commercial_rehearsal_invoice(e."invoiceId",e."customerAccountId") OR NOT commercial_rehearsal_actor(e."customerAccountId",NEW."reviewerIdentityId",NEW."reviewerMembershipId",'platform.billing.settlement.rehearse.closeout') THEN RAISE EXCEPTION 'Scoped isolated closeout reviewer required'; END IF;
 SELECT * INTO a FROM "CommercialSettlementRehearsalApproval" WHERE "evidenceId"=e."id";
 SELECT * INTO p FROM "CommercialSettlementRehearsalPosting" WHERE "evidenceId"=e."id";
 SELECT * INTO o FROM "CommercialSettlementRehearsalNoticeOutcome" WHERE "evidenceId"=e."id";
 IF a."evidenceId" IS NULL OR p."evidenceId" IS NULL OR o."evidenceId" IS NULL OR NEW."reviewerIdentityId" IN (e."observerIdentityId",a."reviewerIdentityId",p."posterIdentityId",o."actorIdentityId") THEN RAISE EXCEPTION 'Independent closeout and recorded synthetic notice outcome required'; END IF;
 SELECT * INTO snap FROM commercial_rehearsal_closeout_snapshot(e."id",e."customerAccountId",e."invoiceId");
 IF NOT FOUND OR snap."revision"<>NEW."revision" OR snap."state"<>NEW."reviewedState" OR snap."state"='AWAITING_NOTICE_OUTCOME' THEN RAISE EXCEPTION 'Current exact synthetic closeout revision required'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION require_commercial_rehearsal_closeout_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM "PlatformAuditEvent" x WHERE x."entityId"=NEW."id" AND x."entityType"='CommercialSettlementRehearsalCloseout' AND x."action"='invoice.payment.synthetic-closeout.reviewed' AND x."actorIdentityId"=NEW."reviewerIdentityId" AND x."actorMembershipId"=NEW."reviewerMembershipId" AND x."metadata"->>'evidenceId'=NEW."evidenceId"::text AND x."metadata"->>'revision'=NEW."revision" AND x."metadata"->>'decision'=NEW."decision" AND x."metadata"->>'deliveryEnabled'='false') THEN RAISE EXCEPTION 'Attributable synthetic closeout audit required'; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER commercial_rehearsal_closeout_guard BEFORE INSERT ON "CommercialSettlementRehearsalCloseout" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_closeout();
CREATE CONSTRAINT TRIGGER commercial_rehearsal_closeout_audit AFTER INSERT ON "CommercialSettlementRehearsalCloseout" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_commercial_rehearsal_closeout_audit();
CREATE TRIGGER commercial_rehearsal_closeout_append_only BEFORE UPDATE OR DELETE ON "CommercialSettlementRehearsalCloseout" FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
CREATE TRIGGER commercial_rehearsal_closeout_no_truncate BEFORE TRUNCATE ON "CommercialSettlementRehearsalCloseout" FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
