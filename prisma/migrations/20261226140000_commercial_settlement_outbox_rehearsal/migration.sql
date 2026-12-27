-- Production-shaped ledger transaction rehearsal, runnable ONLY in the
-- dedicated disposable acceptance database and on distinct synthetic invoices.
-- No ordinary payment route, Stripe sandbox evidence, live provider, sender,
-- notification worker, or permission preset is connected to these tables.
INSERT INTO "PlatformPermission" ("id","key","description") VALUES
 (gen_random_uuid(),'platform.billing.settlement.rehearse.observe','Record isolated synthetic full-capture evidence'),
 (gen_random_uuid(),'platform.billing.settlement.rehearse.approve','Independently approve isolated synthetic full capture'),
 (gen_random_uuid(),'platform.billing.settlement.rehearse.post','Exercise commercial ledger posting in isolated synthetic fixture'),
 (gen_random_uuid(),'platform.billing.settlement.rehearse.notice','Independently record a synthetic notification disposition')
 ON CONFLICT ("key") DO NOTHING;

CREATE FUNCTION commercial_rehearsal_database() RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT current_database()='trace_qms_stripe_acceptance_test'
 AND current_user='trace_qms_stripe_acceptance' AND current_schema()='public';
$$;

-- Lock only a separate fixture: explicitly NOT an enrolled Stripe sandbox
-- account. This preserves the invariant that actual test-mode receipts and
-- synthetic sandbox ledger balances never become commercial money.
CREATE FUNCTION commercial_rehearsal_invoice(invoice uuid, account uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF NOT commercial_rehearsal_database() THEN RETURN false; END IF;
 PERFORM 1 FROM "CommercialInvoice" i
 JOIN "CustomerAccount" a ON a."id"=i."customerAccountId"
 JOIN "Organization" o ON o."id"=a."organizationId"
 WHERE i."id"=invoice AND a."id"=account AND a."status"='ACTIVE'
 AND i."status"='ISSUED' AND i."currency"='USD'
 AND i."reason"='Synthetic commercial settlement rehearsal'
 AND a."legalName"='Synthetic commercial settlement rehearsal'
 AND o."legalName"='Synthetic commercial settlement rehearsal'
 AND o."loginCode"='commercial-rehearsal-'||account::text AND o."active"=true
 AND NOT EXISTS(SELECT 1 FROM "HostedSandboxEnrollment" x WHERE x."customerAccountId"=account)
 AND NOT EXISTS(SELECT 1 FROM "HostedSandboxCheckoutReservation" x WHERE x."invoiceId"=invoice)
 FOR UPDATE OF i,a,o;
 RETURN FOUND;
END $$;
CREATE FUNCTION commercial_rehearsal_actor(account uuid, identity uuid, membership uuid, grant_key text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF NOT commercial_rehearsal_database() THEN RETURN false; END IF;
 PERFORM 1 FROM "PlatformIdentity" i JOIN "PlatformMembership" m ON m."identityId"=i."id"
 JOIN "User" u ON u."id"=i."sourceUserId" JOIN "CustomerAccount" a ON a."organizationId"=u."organizationId"
 JOIN "PlatformMembershipRole" mr ON mr."membershipId"=m."id"
 JOIN "PlatformRolePermission" rp ON rp."roleId"=mr."roleId" JOIN "PlatformPermission" p ON p."id"=rp."permissionId"
 WHERE a."id"=account AND i."id"=identity AND m."id"=membership
 AND i."status"='ACTIVE' AND m."status"='ACTIVE' AND u."status"='ACTIVE'
 AND p."key"=grant_key AND lower(u."email") LIKE '%@example.invalid'
 FOR SHARE OF i,m,u,mr,rp,p;
 RETURN FOUND;
END $$;

CREATE TABLE "CommercialSettlementRehearsalEvidence" (
 "id" uuid PRIMARY KEY, "paymentKey" uuid NOT NULL UNIQUE,
 "invoiceId" uuid NOT NULL UNIQUE REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
 "customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
 "amountCents" integer NOT NULL CHECK ("amountCents">0),
 "currency" text NOT NULL CHECK ("currency"='USD'),
 "receivedAt" timestamptz(3) NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 "observerIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "observerMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "source" text NOT NULL DEFAULT 'ISOLATED_SYNTHETIC_CAPTURE' CHECK ("source"='ISOLATED_SYNTHETIC_CAPTURE')
);
CREATE TABLE "CommercialSettlementRehearsalApproval" (
 "evidenceId" uuid PRIMARY KEY REFERENCES "CommercialSettlementRehearsalEvidence"("id") ON DELETE RESTRICT,
 "reviewerIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "reviewerMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE "CommercialSettlementRehearsalPosting" (
 "evidenceId" uuid PRIMARY KEY REFERENCES "CommercialSettlementRehearsalApproval"("evidenceId") ON DELETE RESTRICT,
 "paymentId" uuid NOT NULL UNIQUE REFERENCES "CommercialPayment"("id") ON DELETE RESTRICT,
 "posterIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "posterMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE "CommercialSettlementRehearsalNotice" (
 "evidenceId" uuid PRIMARY KEY REFERENCES "CommercialSettlementRehearsalPosting"("evidenceId") ON DELETE RESTRICT,
 "contactVersion" integer NOT NULL CHECK ("contactVersion">=0),
 "contactDigest" text NOT NULL CHECK ("contactDigest"~'^[a-f0-9]{64}$'),
 "recipientHashes" text[] NOT NULL CHECK (cardinality("recipientHashes")<=20),
 "initialState" text NOT NULL CHECK ("initialState" IN ('READY_NOT_SENT','SUPPRESSED_NO_CONTACT','HELD_INVALID_CONTACT')),
 "template" text NOT NULL DEFAULT 'SYNTHETIC_PAYMENT_RECEIPT_V1' CHECK ("template"='SYNTHETIC_PAYMENT_RECEIPT_V1'),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (("initialState"='READY_NOT_SENT')=(cardinality("recipientHashes")>0))
);
CREATE TABLE "CommercialSettlementRehearsalNoticeOutcome" (
 "evidenceId" uuid PRIMARY KEY REFERENCES "CommercialSettlementRehearsalNotice"("evidenceId") ON DELETE RESTRICT,
 "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "outcome" text NOT NULL CHECK ("outcome" IN ('SIMULATED_ACCEPTED','SIMULATED_FAILED','SIMULATED_UNKNOWN','HELD_CONTACT_CHANGED','HELD_PAYMENT_REVERSED','SUPPRESSED')),
 "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION guard_commercial_rehearsal_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT commercial_rehearsal_invoice(NEW."invoiceId",NEW."customerAccountId")
 OR NOT commercial_rehearsal_actor(NEW."customerAccountId",NEW."observerIdentityId",NEW."observerMembershipId",'platform.billing.settlement.rehearse.observe')
 OR NEW."receivedAt">clock_timestamp()
 OR commercial_invoice_remaining(NEW."invoiceId")<>NEW."amountCents"
 OR commercial_invoice_void_disposition(NEW."invoiceId")<>'AVAILABLE'
 THEN RAISE EXCEPTION 'Isolated full-capture evidence required'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION guard_commercial_rehearsal_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence";
BEGIN
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=NEW."evidenceId";
 IF NOT FOUND OR NOT commercial_rehearsal_invoice(e."invoiceId",e."customerAccountId")
 OR NOT commercial_rehearsal_actor(e."customerAccountId",e."observerIdentityId",e."observerMembershipId",'platform.billing.settlement.rehearse.observe')
 OR NOT commercial_rehearsal_actor(e."customerAccountId",NEW."reviewerIdentityId",NEW."reviewerMembershipId",'platform.billing.settlement.rehearse.approve')
 OR e."observerIdentityId"=NEW."reviewerIdentityId" OR commercial_invoice_remaining(e."invoiceId")<>e."amountCents"
 OR commercial_invoice_void_disposition(e."invoiceId")<>'AVAILABLE'
 THEN RAISE EXCEPTION 'Current independent synthetic approval required'; END IF;
 RETURN NEW;
END $$;
-- Tagged rehearsal payments cannot be inserted on any deployed database, even
-- by bypassing the service. Ordinary manual/accounting payment paths unchanged.
CREATE FUNCTION guard_commercial_rehearsal_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; a "CommercialSettlementRehearsalApproval";
BEGIN
 IF left(NEW."reference",28)<>'synthetic-online-settlement:' THEN RETURN NEW; END IF;
 IF NOT commercial_rehearsal_database() THEN RAISE EXCEPTION 'Synthetic posting is disabled outside disposable database'; END IF;
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE 'synthetic-online-settlement:'||"id"::text=NEW."reference";
 IF NOT FOUND THEN RAISE EXCEPTION 'Synthetic evidence required'; END IF;
 SELECT * INTO a FROM "CommercialSettlementRehearsalApproval" WHERE "evidenceId"=e."id";
 IF NOT FOUND OR NOT commercial_rehearsal_invoice(e."invoiceId",e."customerAccountId")
 OR NOT commercial_rehearsal_actor(e."customerAccountId",e."observerIdentityId",e."observerMembershipId",'platform.billing.settlement.rehearse.observe')
 OR NOT commercial_rehearsal_actor(e."customerAccountId",a."reviewerIdentityId",a."reviewerMembershipId",'platform.billing.settlement.rehearse.approve')
 OR e."observerIdentityId"=NEW."createdByIdentityId" OR a."reviewerIdentityId"=NEW."createdByIdentityId"
 OR NEW."invoiceId"<>e."invoiceId" OR NEW."amountCents"<>e."amountCents" OR NEW."receivedAt"<>e."receivedAt" OR NEW."method"<>'CARD'
 OR NEW."reason"<>'Synthetic commercial settlement rehearsal'
 OR commercial_invoice_remaining(e."invoiceId")<>e."amountCents" OR commercial_invoice_void_disposition(e."invoiceId")<>'AVAILABLE'
 THEN RAISE EXCEPTION 'Current matching synthetic capture and independent posting required'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION guard_commercial_rehearsal_posting() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; a "CommercialSettlementRehearsalApproval"; p "CommercialPayment";
BEGIN
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=NEW."evidenceId";
 SELECT * INTO a FROM "CommercialSettlementRehearsalApproval" WHERE "evidenceId"=NEW."evidenceId";
 SELECT * INTO p FROM "CommercialPayment" WHERE "id"=NEW."paymentId";
 IF e."id" IS NULL OR a."evidenceId" IS NULL OR p."id" IS NULL OR NOT commercial_rehearsal_invoice(e."invoiceId",e."customerAccountId")
 OR NOT commercial_rehearsal_actor(e."customerAccountId",NEW."posterIdentityId",NEW."posterMembershipId",'platform.billing.settlement.rehearse.post')
 OR NOT commercial_rehearsal_actor(e."customerAccountId",e."observerIdentityId",e."observerMembershipId",'platform.billing.settlement.rehearse.observe')
 OR NOT commercial_rehearsal_actor(e."customerAccountId",a."reviewerIdentityId",a."reviewerMembershipId",'platform.billing.settlement.rehearse.approve')
 OR NEW."posterIdentityId" IN (e."observerIdentityId",a."reviewerIdentityId")
 OR p."invoiceId"<>e."invoiceId" OR p."reference"<>'synthetic-online-settlement:'||e."id"::text
 OR p."createdByIdentityId"<>NEW."posterIdentityId" OR p."amountCents"<>e."amountCents" OR p."receivedAt"<>e."receivedAt"
 OR commercial_invoice_remaining(e."invoiceId")<>0 THEN RAISE EXCEPTION 'Exact synthetic commercial posting required'; END IF;
 RETURN NEW;
END $$;
-- Derive immutable recipient hashes and a contact snapshot, never an actual
-- delivery address. Real/invalid addresses cause a hold, never partial send.
CREATE FUNCTION commercial_rehearsal_notice_snapshot(account uuid)
 RETURNS TABLE("contactVersion" integer,"contactDigest" text,"recipientHashes" text[],"initialState" text) LANGUAGE plpgsql AS $$
DECLARE contact jsonb; v integer; hashes text[]; invalid boolean;
BEGIN
 IF NOT commercial_rehearsal_database() OR NOT EXISTS(SELECT 1 FROM "CustomerAccount" a JOIN "Organization" o ON o."id"=a."organizationId" WHERE a."id"=account AND a."legalName"='Synthetic commercial settlement rehearsal' AND o."loginCode"='commercial-rehearsal-'||account::text AND NOT EXISTS(SELECT 1 FROM "HostedSandboxEnrollment" x WHERE x."customerAccountId"=account)) THEN RAISE EXCEPTION 'Synthetic contact scope required'; END IF;
 SELECT c."contacts",c."version" INTO contact,v FROM "ClientBillingContacts" c WHERE c."customerAccountId"=account FOR SHARE;
 contact:=COALESCE(contact,'[]'::jsonb); v:=COALESCE(v,0);
 SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(contact) x
 WHERE x->>'purpose' IN ('PRIMARY','ACCOUNTS_PAYABLE') AND
 COALESCE(lower(btrim(x->>'email')),'') !~ '^[a-z0-9._%+\-]+@example[.]invalid$') INTO invalid;
 SELECT COALESCE(array_agg(DISTINCT encode(digest(lower(btrim(x->>'email')),'sha256'),'hex') ORDER BY encode(digest(lower(btrim(x->>'email')),'sha256'),'hex')),'{}'::text[])
 INTO hashes FROM jsonb_array_elements(contact) x WHERE x->>'purpose' IN ('PRIMARY','ACCOUNTS_PAYABLE') AND NOT invalid;
 RETURN QUERY SELECT v,encode(digest(contact::text,'sha256'),'hex'),hashes,
 CASE WHEN invalid THEN 'HELD_INVALID_CONTACT' WHEN cardinality(hashes)=0 THEN 'SUPPRESSED_NO_CONTACT' ELSE 'READY_NOT_SENT' END;
END $$;
CREATE FUNCTION guard_commercial_rehearsal_notice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; snapshot record;
BEGIN
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=NEW."evidenceId";
 IF NOT FOUND OR NOT commercial_rehearsal_invoice(e."invoiceId",e."customerAccountId") THEN RAISE EXCEPTION 'Synthetic notice scope required'; END IF;
 SELECT * INTO snapshot FROM commercial_rehearsal_notice_snapshot(e."customerAccountId");
 IF ROW(NEW."contactVersion",NEW."contactDigest",NEW."recipientHashes",NEW."initialState") IS DISTINCT FROM
 ROW(snapshot."contactVersion",snapshot."contactDigest",snapshot."recipientHashes",snapshot."initialState") THEN RAISE EXCEPTION 'Current contact snapshot required'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION commercial_rehearsal_notice_disposition(evidence uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; n "CommercialSettlementRehearsalNotice"; p "CommercialSettlementRehearsalPosting"; snapshot record;
BEGIN
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=evidence;
 SELECT * INTO n FROM "CommercialSettlementRehearsalNotice" WHERE "evidenceId"=evidence;
 SELECT * INTO p FROM "CommercialSettlementRehearsalPosting" WHERE "evidenceId"=evidence;
 IF e."id" IS NULL OR n."evidenceId" IS NULL OR p."evidenceId" IS NULL OR NOT commercial_rehearsal_invoice(e."invoiceId",e."customerAccountId") THEN RETURN 'DENIED'; END IF;
 IF EXISTS(SELECT 1 FROM "CommercialPaymentReversal" WHERE "paymentId"=p."paymentId") THEN RETURN 'HELD_PAYMENT_REVERSED'; END IF;
 SELECT * INTO snapshot FROM commercial_rehearsal_notice_snapshot(e."customerAccountId");
 IF ROW(n."contactVersion",n."contactDigest",n."recipientHashes",n."initialState") IS DISTINCT FROM ROW(snapshot."contactVersion",snapshot."contactDigest",snapshot."recipientHashes",snapshot."initialState") THEN RETURN 'HELD_CONTACT_CHANGED'; END IF;
 IF n."initialState"<>'READY_NOT_SENT' THEN RETURN 'SUPPRESSED'; END IF;
 RETURN 'READY_NOT_SENT';
END $$;
CREATE FUNCTION guard_commercial_rehearsal_notice_outcome() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e "CommercialSettlementRehearsalEvidence"; p "CommercialSettlementRehearsalPosting"; disposition text;
BEGIN
 SELECT * INTO e FROM "CommercialSettlementRehearsalEvidence" WHERE "id"=NEW."evidenceId";
 SELECT * INTO p FROM "CommercialSettlementRehearsalPosting" WHERE "evidenceId"=NEW."evidenceId";
 IF e."id" IS NULL OR p."evidenceId" IS NULL OR p."posterIdentityId"=NEW."actorIdentityId"
 OR NOT commercial_rehearsal_actor(e."customerAccountId",NEW."actorIdentityId",NEW."actorMembershipId",'platform.billing.settlement.rehearse.notice')
 THEN RAISE EXCEPTION 'Independent synthetic notice reviewer required'; END IF;
 disposition:=commercial_rehearsal_notice_disposition(e."id");
 IF (disposition='READY_NOT_SENT' AND NEW."outcome" NOT IN ('SIMULATED_ACCEPTED','SIMULATED_FAILED','SIMULATED_UNKNOWN'))
 OR (disposition<>'READY_NOT_SENT' AND NEW."outcome"<>disposition) THEN RAISE EXCEPTION 'Current synthetic notice disposition required'; END IF;
 RETURN NEW;
END $$;
-- A tagged payment cannot commit without exact posting, immutable notification
-- outbox and attributable audit event in the SAME transaction.
CREATE FUNCTION require_commercial_rehearsal_atomic_handoff() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF left(NEW."reference",28)='synthetic-online-settlement:' AND NOT EXISTS(
 SELECT 1 FROM "CommercialSettlementRehearsalPosting" p JOIN "CommercialSettlementRehearsalNotice" n ON n."evidenceId"=p."evidenceId"
 JOIN "PlatformAuditEvent" a ON a."entityId"=p."paymentId" AND a."entityType"='CommercialPayment'
 AND a."action"='invoice.payment.synthetic-settlement-rehearsal' AND a."actorIdentityId"=p."posterIdentityId" AND a."actorMembershipId"=p."posterMembershipId"
 WHERE p."paymentId"=NEW."id")
 THEN RAISE EXCEPTION 'Atomic synthetic settlement and notice handoff required'; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER commercial_rehearsal_evidence_guard BEFORE INSERT ON "CommercialSettlementRehearsalEvidence" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_evidence();
CREATE TRIGGER commercial_rehearsal_approval_guard BEFORE INSERT ON "CommercialSettlementRehearsalApproval" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_approval();
CREATE TRIGGER commercial_rehearsal_payment_guard BEFORE INSERT ON "CommercialPayment" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_payment();
CREATE CONSTRAINT TRIGGER commercial_rehearsal_payment_handoff AFTER INSERT ON "CommercialPayment" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_commercial_rehearsal_atomic_handoff();
CREATE TRIGGER commercial_rehearsal_posting_guard BEFORE INSERT ON "CommercialSettlementRehearsalPosting" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_posting();
CREATE TRIGGER commercial_rehearsal_notice_guard BEFORE INSERT ON "CommercialSettlementRehearsalNotice" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_notice();
CREATE TRIGGER commercial_rehearsal_notice_outcome_guard BEFORE INSERT ON "CommercialSettlementRehearsalNoticeOutcome" FOR EACH ROW EXECUTE FUNCTION guard_commercial_rehearsal_notice_outcome();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['CommercialSettlementRehearsalEvidence','CommercialSettlementRehearsalApproval','CommercialSettlementRehearsalPosting','CommercialSettlementRehearsalNotice','CommercialSettlementRehearsalNoticeOutcome'] LOOP
 EXECUTE format('CREATE TRIGGER commercial_rehearsal_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 EXECUTE format('CREATE TRIGGER commercial_rehearsal_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 END LOOP;
END $$;
