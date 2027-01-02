-- Preserve v1 acknowledgements as immutable history. Each new acknowledgement
-- binds to exact current invoice, ledger and checkout evidence, even when held.
CREATE TABLE "StripeSandboxAutopayFailureFollowupRevision" (
 "scheduleId" uuid NOT NULL REFERENCES "StripeSandboxAutopayOutcome"("scheduleId") ON DELETE RESTRICT,
 "organizationId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "invoiceState" text NOT NULL CHECK ("invoiceState" IN ('UNCHANGED_BALANCE','INVOICE_CHANGED_OR_HELD')),
 "revisionSha256" text NOT NULL CHECK ("revisionSha256" ~ '^[0-9a-f]{64}$'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY ("scheduleId","revisionSha256"),
 FOREIGN KEY ("scheduleId","organizationId") REFERENCES "StripeSandboxAutopaySchedule"("id","organizationId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE INDEX stripe_sandbox_followup_revision_history ON "StripeSandboxAutopayFailureFollowupRevision" ("scheduleId","createdAt" DESC,"revisionSha256");

CREATE FUNCTION stripe_sandbox_autopay_failure_revision(schedule_id uuid, invoice_state text) RETURNS text
LANGUAGE plpgsql SET TimeZone TO 'UTC' AS $$
DECLARE s "StripeSandboxAutopaySchedule"; o "StripeSandboxAutopayOutcome"; invoice "CommercialInvoice"; evidence jsonb;
BEGIN
 SELECT * INTO s FROM "StripeSandboxAutopaySchedule" WHERE "id"=schedule_id;
 SELECT * INTO o FROM "StripeSandboxAutopayOutcome" WHERE "scheduleId"=schedule_id AND "outcome"='FAILED_MANUAL_FALLBACK';
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO invoice FROM "CommercialInvoice" WHERE "id"=s."invoiceId" AND "customerAccountId"=s."customerAccountId" FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT jsonb_build_array('sandbox-failure-followup-v2',s."id",o."createdAt",invoice_state,
   invoice."id",invoice."status",invoice."currency",invoice."baseAmountCents",invoice."issuedAt",invoice."dueAt",invoice."voidedAt",
   (SELECT COALESCE(jsonb_agg(jsonb_build_array(p."id",p."amountCents",r."id") ORDER BY p."id"),'[]'::jsonb)
     FROM "CommercialPayment" p LEFT JOIN "CommercialPaymentReversal" r ON r."paymentId"=p."id" WHERE p."invoiceId"=invoice."id"),
   (SELECT COALESCE(jsonb_agg(jsonb_build_array(c."id",c."amountCents",r."id") ORDER BY c."id"),'[]'::jsonb)
     FROM "CommercialInvoiceCredit" c LEFT JOIN "CommercialCreditReversal" r ON r."creditId"=c."id" WHERE c."invoiceId"=invoice."id"),
   (SELECT COALESCE(jsonb_agg(r."id" ORDER BY r."id"),'[]'::jsonb) FROM "HostedSandboxCheckoutReservation" r WHERE r."invoiceId"=invoice."id"),
   (SELECT COALESCE(jsonb_agg(a."id" ORDER BY a."id"),'[]'::jsonb) FROM "StripeSandboxAutopaySchedule" a WHERE a."invoiceId"=invoice."id"))
 INTO evidence;
 RETURN encode(digest(evidence::text,'sha256'),'hex');
END $$;

CREATE FUNCTION guard_stripe_sandbox_autopay_failure_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF stripe_sandbox_autopay_failure_revision(NEW."scheduleId",NEW."invoiceState") IS DISTINCT FROM NEW."revisionSha256"
 THEN RAISE EXCEPTION 'Current failed rehearsal revision required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_autopay_followup_guard BEFORE INSERT ON "StripeSandboxAutopayFailureFollowupRevision" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_autopay_failure_followup();
CREATE TRIGGER stripe_sandbox_autopay_revision_guard BEFORE INSERT ON "StripeSandboxAutopayFailureFollowupRevision" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_autopay_failure_revision();
CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON "StripeSandboxAutopayFailureFollowupRevision" FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON "StripeSandboxAutopayFailureFollowupRevision" FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
