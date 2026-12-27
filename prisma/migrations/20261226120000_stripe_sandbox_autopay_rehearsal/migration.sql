-- Synthetic-only autopay administration. No stored payment instrument, real
-- mandate, provider call, ClientPaymentPreference or commercial posting.
INSERT INTO "Permission" ("id","key","description") VALUES
 (gen_random_uuid(),'billing.sandbox.autopay.consent','Record or revoke synthetic-only autopay consent'),
 (gen_random_uuid(),'billing.sandbox.autopay.mandate','Independently attest a synthetic-only autopay mandate'),
 (gen_random_uuid(),'billing.sandbox.autopay.schedule','Schedule or cancel a single synthetic invoice rehearsal'),
 (gen_random_uuid(),'billing.sandbox.autopay.rehearse','Independently record the result of a due synthetic-only autopay rehearsal')
 ON CONFLICT ("key") DO NOTHING;

CREATE TABLE "StripeSandboxAutopayConsent" (
 "id" uuid PRIMARY KEY,
 "provider" text NOT NULL DEFAULT 'stripe' CHECK ("provider"='stripe'),
 "providerAccountId" text NOT NULL,
 "customerAccountId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "previousId" uuid UNIQUE,
 "action" text NOT NULL CHECK ("action" IN ('ACCEPTED','REVOKED')),
 "termsVersion" text NOT NULL CHECK ("termsVersion"='SYNTHETIC_AUTOPAY_V1'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 "ordinal" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 UNIQUE ("id","providerAccountId","customerAccountId","organizationId"),
 FOREIGN KEY ("provider","providerAccountId","customerAccountId") REFERENCES "HostedSandboxEnrollment"("provider","providerAccountId","customerAccountId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("previousId","providerAccountId","customerAccountId","organizationId") REFERENCES "StripeSandboxAutopayConsent"("id","providerAccountId","customerAccountId","organizationId") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "StripeSandboxAutopayConsent_root_idx" ON "StripeSandboxAutopayConsent"("providerAccountId","customerAccountId") WHERE "previousId" IS NULL;
CREATE INDEX "StripeSandboxAutopayConsent_scope_idx" ON "StripeSandboxAutopayConsent"("providerAccountId","customerAccountId","ordinal" DESC);

CREATE TABLE "StripeSandboxAutopayMandate" (
 "consentId" uuid PRIMARY KEY,
 "providerAccountId" text NOT NULL,
 "customerAccountId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY ("consentId","providerAccountId","customerAccountId","organizationId") REFERENCES "StripeSandboxAutopayConsent"("id","providerAccountId","customerAccountId","organizationId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);

CREATE TABLE "StripeSandboxAutopaySchedule" (
 "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "consentId" uuid NOT NULL REFERENCES "StripeSandboxAutopayMandate"("consentId") ON DELETE RESTRICT,
 "providerAccountId" text NOT NULL,
 "customerAccountId" uuid NOT NULL,
 "organizationId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "invoiceId" uuid NOT NULL UNIQUE,
 "invoiceRevision" text NOT NULL CHECK ("invoiceRevision" ~ '^[0-9a-f]{64}$'),
 "amountCents" integer NOT NULL CHECK ("amountCents">0),
 "currency" text NOT NULL CHECK ("currency"='USD'),
 "dueAt" timestamptz NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE ("id","organizationId"),
 FOREIGN KEY ("consentId","providerAccountId","customerAccountId","organizationId") REFERENCES "StripeSandboxAutopayConsent"("id","providerAccountId","customerAccountId","organizationId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT,
 FOREIGN KEY ("invoiceId","customerAccountId") REFERENCES "CommercialInvoice"("id","customerAccountId") ON DELETE RESTRICT
);
CREATE INDEX "StripeSandboxAutopaySchedule_scope_idx" ON "StripeSandboxAutopaySchedule"("providerAccountId","customerAccountId","createdAt" DESC,"id");

CREATE TABLE "StripeSandboxAutopayOutcome" (
 "scheduleId" uuid PRIMARY KEY,
 "organizationId" uuid NOT NULL,
 "actorUserId" uuid NOT NULL,
 "outcome" text NOT NULL CHECK ("outcome" IN ('SIMULATED_SUCCESS','FAILED_MANUAL_FALLBACK','CANCELLED')),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY ("scheduleId","organizationId") REFERENCES "StripeSandboxAutopaySchedule"("id","organizationId") ON DELETE RESTRICT,
 FOREIGN KEY ("organizationId","actorUserId") REFERENCES "User"("organizationId","id") ON DELETE RESTRICT
);

CREATE FUNCTION stripe_sandbox_autopay_scope(merchant text, account uuid, org uuid, actor uuid, grant_key text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM "HostedSandboxEnrollment" e JOIN "CustomerAccount" ca ON ca."id"=e."customerAccountId" JOIN "Organization" o ON o."id"=ca."organizationId"
 WHERE e."provider"='stripe' AND e."providerAccountId"=merchant AND e."customerAccountId"=account AND ca."organizationId"=org AND ca."status"='ACTIVE' AND o."active" FOR UPDATE OF ca,e;
 RETURN FOUND AND NOT EXISTS(SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v WHERE v."provider"='stripe' AND v."providerAccountId"=merchant AND v."customerAccountId"=account)
 AND stripe_sandbox_financial_has_grant(org,actor,grant_key);
END $$;

CREATE FUNCTION stripe_sandbox_autopay_mandate_current(consent uuid) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS (
  SELECT 1 FROM "StripeSandboxAutopayConsent" c JOIN "StripeSandboxAutopayMandate" m ON m."consentId"=c."id"
  WHERE c."id"=consent AND c."action"='ACCEPTED'
  AND NOT EXISTS(SELECT 1 FROM "StripeSandboxAutopayConsent" n WHERE n."previousId"=c."id")
  AND stripe_sandbox_financial_has_grant(c."organizationId",c."actorUserId",'billing.sandbox.autopay.consent')
  AND stripe_sandbox_financial_has_grant(c."organizationId",m."actorUserId",'billing.sandbox.autopay.mandate')
 )
$$;

CREATE FUNCTION guard_stripe_sandbox_autopay_consent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior "StripeSandboxAutopayConsent";
BEGIN
 IF NOT stripe_sandbox_autopay_scope(NEW."providerAccountId",NEW."customerAccountId",NEW."organizationId",NEW."actorUserId",'billing.sandbox.autopay.consent') THEN RAISE EXCEPTION 'Explicit synthetic consent grant and enrollment required'; END IF;
 SELECT * INTO prior FROM "StripeSandboxAutopayConsent" WHERE "providerAccountId"=NEW."providerAccountId" AND "customerAccountId"=NEW."customerAccountId" ORDER BY "ordinal" DESC LIMIT 1;
 IF NEW."previousId" IS DISTINCT FROM prior."id" OR (prior."id" IS NULL AND NEW."action"<>'ACCEPTED') OR NEW."action"=prior."action" THEN RAISE EXCEPTION 'Current alternating consent revision required'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION guard_stripe_sandbox_autopay_mandate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "StripeSandboxAutopayConsent";
BEGIN
 IF NOT stripe_sandbox_autopay_scope(NEW."providerAccountId",NEW."customerAccountId",NEW."organizationId",NEW."actorUserId",'billing.sandbox.autopay.mandate') THEN RAISE EXCEPTION 'Synthetic mandate grant required'; END IF;
 SELECT * INTO c FROM "StripeSandboxAutopayConsent" WHERE "id"=NEW."consentId" AND "customerAccountId"=NEW."customerAccountId" AND "organizationId"=NEW."organizationId" AND "providerAccountId"=NEW."providerAccountId";
 IF NOT FOUND OR c."action"<>'ACCEPTED' OR c."actorUserId"=NEW."actorUserId" OR EXISTS(SELECT 1 FROM "StripeSandboxAutopayConsent" n WHERE n."previousId"=c."id") OR NOT stripe_sandbox_financial_has_grant(c."organizationId",c."actorUserId",'billing.sandbox.autopay.consent') THEN RAISE EXCEPTION 'Independent current synthetic consent required'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION stripe_sandbox_autopay_invoice_current(invoice uuid, account uuid, amount integer, due timestamptz) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM "CommercialInvoice" i WHERE i."id"=invoice AND i."customerAccountId"=account AND i."status"='ISSUED' AND i."currency"='USD' AND i."dueAt"=due FOR UPDATE;
 RETURN FOUND AND commercial_invoice_remaining(invoice) IS NOT DISTINCT FROM amount::bigint
 AND NOT EXISTS(SELECT 1 FROM "HostedSandboxCheckoutReservation" r WHERE r."invoiceId"=invoice);
END $$;

CREATE FUNCTION guard_stripe_sandbox_autopay_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT stripe_sandbox_autopay_scope(NEW."providerAccountId",NEW."customerAccountId",NEW."organizationId",NEW."actorUserId",'billing.sandbox.autopay.schedule')
 OR NOT stripe_sandbox_autopay_mandate_current(NEW."consentId")
 OR NOT stripe_sandbox_autopay_invoice_current(NEW."invoiceId",NEW."customerAccountId",NEW."amountCents",NEW."dueAt") THEN RAISE EXCEPTION 'Current synthetic mandate and unreserved invoice required'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION guard_stripe_sandbox_autopay_outcome() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s "StripeSandboxAutopaySchedule"; c "StripeSandboxAutopayConsent"; m "StripeSandboxAutopayMandate";
BEGIN
 SELECT * INTO s FROM "StripeSandboxAutopaySchedule" WHERE "id"=NEW."scheduleId" AND "organizationId"=NEW."organizationId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Scoped synthetic schedule required'; END IF;
 IF NEW."outcome"='CANCELLED' THEN
  IF NOT stripe_sandbox_autopay_scope(s."providerAccountId",s."customerAccountId",s."organizationId",NEW."actorUserId",'billing.sandbox.autopay.schedule') THEN RAISE EXCEPTION 'Synthetic schedule grant required'; END IF;
 ELSE
  SELECT * INTO c FROM "StripeSandboxAutopayConsent" WHERE "id"=s."consentId";
  SELECT * INTO m FROM "StripeSandboxAutopayMandate" WHERE "consentId"=s."consentId";
  IF NOT stripe_sandbox_autopay_scope(s."providerAccountId",s."customerAccountId",s."organizationId",NEW."actorUserId",'billing.sandbox.autopay.rehearse')
  OR NEW."actorUserId" IN (s."actorUserId",c."actorUserId",m."actorUserId")
  OR s."dueAt">clock_timestamp() OR NOT stripe_sandbox_autopay_mandate_current(s."consentId")
  OR NOT stripe_sandbox_autopay_invoice_current(s."invoiceId",s."customerAccountId",s."amountCents",s."dueAt") THEN RAISE EXCEPTION 'Independent due synthetic rehearsal and unchanged invoice required'; END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER stripe_sandbox_autopay_consent_guard BEFORE INSERT ON "StripeSandboxAutopayConsent" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_autopay_consent();
CREATE TRIGGER stripe_sandbox_autopay_mandate_guard BEFORE INSERT ON "StripeSandboxAutopayMandate" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_autopay_mandate();
CREATE TRIGGER stripe_sandbox_autopay_schedule_guard BEFORE INSERT ON "StripeSandboxAutopaySchedule" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_autopay_schedule();
CREATE TRIGGER stripe_sandbox_autopay_outcome_guard BEFORE INSERT ON "StripeSandboxAutopayOutcome" FOR EACH ROW EXECUTE FUNCTION guard_stripe_sandbox_autopay_outcome();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['StripeSandboxAutopayConsent','StripeSandboxAutopayMandate','StripeSandboxAutopaySchedule','StripeSandboxAutopayOutcome'] LOOP
  EXECUTE format('CREATE TRIGGER hosted_sandbox_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
  EXECUTE format('CREATE TRIGGER hosted_sandbox_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 END LOOP;
END $$;
