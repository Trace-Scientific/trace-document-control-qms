-- Immutable rehearsal previews only; never an outbox, delivery request or
-- recipient record. Independent manual follow-up is not proof of settlement.
INSERT INTO "Permission" ("id","key","description") VALUES
 (gen_random_uuid(),'billing.sandbox.autopay.notice','Record a synthetic autopay notification preview without delivery'),
 (gen_random_uuid(),'billing.sandbox.autopay.followup','Independently acknowledge manual follow-up of a failed synthetic autopay rehearsal')
 ON CONFLICT ("key") DO NOTHING;
CREATE TABLE "StripeSandboxAutopayNotice" (
 "scheduleId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "kind" text NOT NULL CHECK ("kind" IN ('UPCOMING','DUE','FAILED','SUCCESS','CANCELLED')),
 "actorUserId" uuid NOT NULL,
 "revisionSha256" text NOT NULL CHECK ("revisionSha256" ~ '^[0-9a-f]{64}$'),
 "templateVersion" text NOT NULL CHECK ("templateVersion"='SANDBOX_NOTICE_V1'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY ("scheduleId","kind"),
 FOREIGN KEY ("scheduleId","organizationId") REFERENCES "StripeSandboxAutopaySchedule"("id","organizationId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE TABLE "StripeSandboxAutopayFailureFollowup" (
 "scheduleId" uuid PRIMARY KEY REFERENCES "StripeSandboxAutopayOutcome"("scheduleId") ON DELETE RESTRICT,
 "organizationId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "invoiceState" text NOT NULL CHECK ("invoiceState" IN ('UNCHANGED_BALANCE','INVOICE_CHANGED_OR_HELD')),
 "revisionSha256" text NOT NULL CHECK ("revisionSha256" ~ '^[0-9a-f]{64}$'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY ("scheduleId","organizationId") REFERENCES "StripeSandboxAutopaySchedule"("id","organizationId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);
CREATE FUNCTION guard_stripe_sandbox_autopay_notice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "StripeSandboxAutopaySchedule"; o "StripeSandboxAutopayOutcome"; expected text; at_time timestamptz;
BEGIN
 SELECT * INTO s FROM "StripeSandboxAutopaySchedule" WHERE "id"=NEW."scheduleId" AND "organizationId"=NEW."organizationId";
 IF NOT FOUND OR NOT stripe_sandbox_autopay_scope(s."providerAccountId",s."customerAccountId",s."organizationId",NEW."actorUserId",'billing.sandbox.autopay.notice')
 THEN RAISE EXCEPTION 'Scoped synthetic notification preview required'; END IF;
 SELECT * INTO o FROM "StripeSandboxAutopayOutcome" WHERE "scheduleId"=s."id";
 at_time:=clock_timestamp();
 IF o."outcome"='CANCELLED' THEN expected:='CANCELLED';
 ELSIF NOT stripe_sandbox_autopay_invoice_current(s."invoiceId",s."customerAccountId",s."amountCents",s."dueAt") THEN RAISE EXCEPTION 'Unchanged unreserved invoice required';
 ELSIF o."outcome"='FAILED_MANUAL_FALLBACK' THEN expected:='FAILED';
 ELSIF o."outcome"='SIMULATED_SUCCESS' THEN expected:='SUCCESS';
 ELSIF NOT stripe_sandbox_autopay_mandate_current(s."consentId") THEN RAISE EXCEPTION 'Current mandate required';
 ELSIF s."dueAt"<=at_time THEN expected:='DUE';
 ELSIF s."dueAt"<=at_time+interval '168 hours' THEN expected:='UPCOMING';
 END IF;
 IF expected IS DISTINCT FROM NEW."kind" THEN RAISE EXCEPTION 'Current synthetic notice classification required'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION guard_stripe_sandbox_autopay_failure_followup() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "StripeSandboxAutopaySchedule"; o "StripeSandboxAutopayOutcome";
BEGIN
 SELECT * INTO s FROM "StripeSandboxAutopaySchedule" WHERE "id"=NEW."scheduleId" AND "organizationId"=NEW."organizationId";
 IF NOT FOUND OR NOT stripe_sandbox_autopay_scope(s."providerAccountId",s."customerAccountId",s."organizationId",NEW."actorUserId",'billing.sandbox.autopay.followup')
 THEN RAISE EXCEPTION 'Scoped independent manual follow-up required'; END IF;
 SELECT * INTO o FROM "StripeSandboxAutopayOutcome" WHERE "scheduleId"=s."id";
 IF NOT FOUND OR o."outcome"<>'FAILED_MANUAL_FALLBACK' OR NEW."actorUserId" IN (o."actorUserId",s."actorUserId")
 THEN RAISE EXCEPTION 'Independent failed rehearsal follow-up required'; END IF;
 IF NEW."invoiceState"='UNCHANGED_BALANCE' AND NOT stripe_sandbox_autopay_invoice_current(s."invoiceId",s."customerAccountId",s."amountCents",s."dueAt")
 THEN RAISE EXCEPTION 'Changed invoice or checkout hold'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER stripe_sandbox_autopay_notice_guard BEFORE INSERT ON "StripeSandboxAutopayNotice" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_autopay_notice();
CREATE TRIGGER stripe_sandbox_autopay_followup_guard BEFORE INSERT ON "StripeSandboxAutopayFailureFollowup" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_autopay_failure_followup();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['StripeSandboxAutopayNotice','StripeSandboxAutopayFailureFollowup'] LOOP
  EXECUTE format('CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
  EXECUTE format('CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 END LOOP;
END $$;
