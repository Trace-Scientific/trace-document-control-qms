-- Detached synthetic local accounting adjustments only. No production-shaped API
-- can execute these adjustments, and the database identity/account guards are mandatory.
INSERT INTO "PlatformPermission" ("id","key","description") VALUES
 (gen_random_uuid(),'platform.billing.adjustment.rehearse.seed','Prepare isolated synthetic accounting adjustment evidence'),
 (gen_random_uuid(),'platform.billing.adjustment.rehearse.prepare','Prepare isolated local adjustment proposal'),
 (gen_random_uuid(),'platform.billing.adjustment.rehearse.review','Independently decide isolated local adjustment proposal'),
 (gen_random_uuid(),'platform.billing.adjustment.rehearse.execute','Execute approved isolated synthetic compensating entries'),
 (gen_random_uuid(),'platform.billing.adjustment.rehearse.verify','Independently verify synthetic adjustment ledger result'),
 (gen_random_uuid(),'platform.billing.adjustment.rehearse.report','Read isolated synthetic accounting adjustment report')
 ON CONFLICT ("key") DO NOTHING;

CREATE TABLE "CommercialSyntheticAdjustmentFixture" (
 "id" uuid PRIMARY KEY,
 "customerAccountId" uuid NOT NULL UNIQUE REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
 "invoiceId" uuid NOT NULL UNIQUE REFERENCES "CommercialInvoice"("id") ON DELETE RESTRICT,
 "kind" text NOT NULL CHECK ("kind" IN ('PAYMENT','CREDIT')),
 "originalPaymentId" uuid UNIQUE REFERENCES "CommercialPayment"("id") DEFERRABLE INITIALLY DEFERRED,
 "originalCreditId" uuid UNIQUE REFERENCES "CommercialInvoiceCredit"("id") DEFERRABLE INITIALLY DEFERRED,
 "originalCents" integer NOT NULL CHECK ("originalCents" BETWEEN 1 AND 1200),
 "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (("kind"='PAYMENT')=("originalPaymentId" IS NOT NULL)),
 CHECK (("kind"='CREDIT')=("originalCreditId" IS NOT NULL))
);
CREATE TABLE "CommercialSyntheticAdjustmentProposal" (
 "id" uuid PRIMARY KEY,
 "fixtureId" uuid NOT NULL REFERENCES "CommercialSyntheticAdjustmentFixture"("id") ON DELETE RESTRICT,
 "sequence" integer NOT NULL CHECK ("sequence">0),
 "revision" text NOT NULL CHECK ("revision"~'^[a-f0-9]{64}$'),
 "strategy" text NOT NULL CHECK ("strategy" IN ('REVERSE_ONLY','REVERSE_AND_REPLACE')),
 "replacementCents" integer NOT NULL CHECK ("replacementCents" BETWEEN 0 AND 1200),
 "beforeCents" integer NOT NULL CHECK ("beforeCents" BETWEEN 0 AND 1200),
 "afterCents" integer NOT NULL CHECK ("afterCents" BETWEEN 0 AND 1200),
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("fixtureId","sequence"),
 CHECK (("strategy"='REVERSE_ONLY')=("replacementCents"=0))
);
CREATE TABLE "CommercialSyntheticAdjustmentDecision" (
 "id" uuid PRIMARY KEY,
 "proposalId" uuid NOT NULL UNIQUE REFERENCES "CommercialSyntheticAdjustmentProposal"("id") ON DELETE RESTRICT,
 "revision" text NOT NULL CHECK ("revision"~'^[a-f0-9]{64}$'),
 "decision" text NOT NULL CHECK ("decision" IN ('APPROVE','RETURN','WITHDRAW')),
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "CommercialSyntheticAdjustmentRevocation" (
 "id" uuid PRIMARY KEY,
 "decisionId" uuid NOT NULL UNIQUE REFERENCES "CommercialSyntheticAdjustmentDecision"("id") ON DELETE RESTRICT,
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "CommercialSyntheticAdjustmentExecution" (
 "id" uuid PRIMARY KEY,
 "fixtureId" uuid NOT NULL UNIQUE REFERENCES "CommercialSyntheticAdjustmentFixture"("id") ON DELETE RESTRICT,
 "proposalId" uuid NOT NULL UNIQUE REFERENCES "CommercialSyntheticAdjustmentProposal"("id") ON DELETE RESTRICT,
 "decisionId" uuid NOT NULL UNIQUE REFERENCES "CommercialSyntheticAdjustmentDecision"("id") ON DELETE RESTRICT,
 "revision" text NOT NULL CHECK ("revision"~'^[a-f0-9]{64}$'),
 "beforeCents" integer NOT NULL CHECK ("beforeCents" BETWEEN 0 AND 1200),
 "afterCents" integer NOT NULL CHECK ("afterCents" BETWEEN 0 AND 1200),
 "paymentReversalId" uuid UNIQUE REFERENCES "CommercialPaymentReversal"("id") DEFERRABLE INITIALLY DEFERRED,
 "creditReversalId" uuid UNIQUE REFERENCES "CommercialCreditReversal"("id") DEFERRABLE INITIALLY DEFERRED,
 "replacementPaymentId" uuid UNIQUE REFERENCES "CommercialPayment"("id") DEFERRABLE INITIALLY DEFERRED,
 "replacementCreditId" uuid UNIQUE REFERENCES "CommercialInvoiceCredit"("id") DEFERRABLE INITIALLY DEFERRED,
 "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (("paymentReversalId" IS NOT NULL)<>("creditReversalId" IS NOT NULL)),
 CHECK ("replacementPaymentId" IS NULL OR "paymentReversalId" IS NOT NULL),
 CHECK ("replacementCreditId" IS NULL OR "creditReversalId" IS NOT NULL)
);
CREATE TABLE "CommercialSyntheticAdjustmentVerification" (
 "id" uuid PRIMARY KEY,
 "executionId" uuid NOT NULL UNIQUE REFERENCES "CommercialSyntheticAdjustmentExecution"("id") ON DELETE RESTRICT,
 "revision" text NOT NULL CHECK ("revision"~'^[a-f0-9]{64}$'),
 "balanceCents" integer NOT NULL CHECK ("balanceCents" BETWEEN 0 AND 1200),
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE FUNCTION synthetic_adjustment_scope(a uuid,i uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF NOT commercial_rehearsal_database() THEN RETURN false; END IF;
 PERFORM 1 FROM "CommercialInvoice" v JOIN "CustomerAccount" c ON c."id"=v."customerAccountId" JOIN "Organization" o ON o."id"=c."organizationId"
 WHERE v."id"=i AND c."id"=a AND c."status"='ACTIVE' AND v."status"='ISSUED' AND v."currency"='USD' AND v."baseAmountCents"=1200
   AND v."reason"='Synthetic local accounting adjustment' AND c."legalName"=v."reason" AND o."legalName"=v."reason"
   AND o."active" AND o."loginCode"='adj-'||a::text
 FOR UPDATE OF v,c,o;
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN NOT EXISTS(SELECT 1 FROM "HostedSandboxEnrollment" WHERE "customerAccountId"=a)
   AND NOT EXISTS(SELECT 1 FROM "HostedSandboxCheckoutReservation" WHERE "invoiceId"=i)
   AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingCustomerMap" WHERE "customerAccountId"=a)
   AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingInvoiceMap" WHERE "invoiceId"=i)
   AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingPaymentMap" m JOIN "CommercialPayment" p ON p."id"=m."paymentId" WHERE p."invoiceId"=i)
   AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingCreditMap" m JOIN "CommercialInvoiceCredit" c ON c."id"=m."creditId" WHERE c."invoiceId"=i)
   AND NOT EXISTS(SELECT 1 FROM "CommercialAccountingSyncJob" j WHERE j."sourceKey" IN (a::text,i::text)
     OR EXISTS(SELECT 1 FROM "CommercialPayment" p WHERE p."invoiceId"=i AND p."id"::text=j."sourceKey")
     OR EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=i AND c."id"::text=j."sourceKey"));
END $$;

-- Exact ledger evidence including all reversal and replacement IDs. The
-- application and database use this same revision, not client-contributed hashes.
CREATE FUNCTION synthetic_adjustment_snapshot(fixture uuid,account uuid,invoice uuid)
RETURNS TABLE("revision" text,"state" text,"kind" text,"originalCents" integer,"balanceCents" bigint,"paymentCount" integer,"creditCount" integer,"reversalCount" integer,"executionId" uuid)
LANGUAGE plpgsql SET timezone='UTC' AS $$
DECLARE f "CommercialSyntheticAdjustmentFixture"%ROWTYPE; x "CommercialSyntheticAdjustmentExecution"%ROWTYPE;
 p "CommercialSyntheticAdjustmentProposal"%ROWTYPE; payments jsonb; credits jsonb; pr jsonb; cr jsonb;
 pc integer; cc integer; reversals integer; balance bigint; original_ok boolean; result_state text;
BEGIN
 IF NOT synthetic_adjustment_scope(account,invoice) THEN RETURN; END IF;
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=fixture AND "customerAccountId"=account AND "invoiceId"=invoice;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO x FROM "CommercialSyntheticAdjustmentExecution" WHERE "fixtureId"=fixture;
 SELECT COALESCE(jsonb_agg(to_jsonb(q) ORDER BY q."id"),'[]'::jsonb),count(*)::integer INTO payments,pc FROM "CommercialPayment" q WHERE q."invoiceId"=invoice;
 SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c."id"),'[]'::jsonb),count(*)::integer INTO credits,cc FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=invoice;
 SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r."id"),'[]'::jsonb) INTO pr FROM "CommercialPaymentReversal" r JOIN "CommercialPayment" q ON q."id"=r."paymentId" WHERE q."invoiceId"=invoice;
 SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r."id"),'[]'::jsonb) INTO cr FROM "CommercialCreditReversal" r JOIN "CommercialInvoiceCredit" c ON c."id"=r."creditId" WHERE c."invoiceId"=invoice;
 reversals:=jsonb_array_length(pr)+jsonb_array_length(cr);
 balance:=commercial_invoice_remaining(invoice);
 original_ok:=CASE WHEN f."kind"='PAYMENT' THEN EXISTS(SELECT 1 FROM "CommercialPayment" q WHERE q."id"=f."originalPaymentId" AND q."invoiceId"=invoice
   AND q."amountCents"=f."originalCents" AND q."reference"='synthetic-local-adjustment:'||fixture::text||':original' AND q."createdByIdentityId"=f."actorIdentityId" AND q."method"='OTHER')
 ELSE EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" q WHERE q."id"=f."originalCreditId" AND q."invoiceId"=invoice AND q."amountCents"=f."originalCents"
   AND q."reference"='synthetic-local-adjustment:'||fixture::text||':original' AND q."createdByIdentityId"=f."actorIdentityId") END;
 result_state:='HELD_LEDGER';
 IF original_ok AND x."id" IS NULL AND pc+cc=1 AND reversals=0 AND balance=1200-f."originalCents" THEN result_state:='READY';
 ELSIF original_ok AND x."id" IS NOT NULL THEN
   SELECT * INTO p FROM "CommercialSyntheticAdjustmentProposal" WHERE "id"=x."proposalId";
   IF balance=x."afterCents" AND reversals=1 AND pc+cc=1+(CASE WHEN p."replacementCents">0 THEN 1 ELSE 0 END)
     AND (CASE WHEN f."kind"='PAYMENT' THEN
       cc=0 AND EXISTS(SELECT 1 FROM "CommercialPaymentReversal" r WHERE r."id"=x."paymentReversalId" AND r."paymentId"=f."originalPaymentId" AND r."createdByIdentityId"=x."actorIdentityId")
       AND (p."replacementCents"=0 OR EXISTS(SELECT 1 FROM "CommercialPayment" q WHERE q."id"=x."replacementPaymentId" AND q."invoiceId"=invoice AND q."amountCents"=p."replacementCents" AND q."createdByIdentityId"=x."actorIdentityId" AND q."method"='OTHER'))
     ELSE pc=0 AND EXISTS(SELECT 1 FROM "CommercialCreditReversal" r WHERE r."id"=x."creditReversalId" AND r."creditId"=f."originalCreditId" AND r."createdByIdentityId"=x."actorIdentityId")
       AND (p."replacementCents"=0 OR EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" q WHERE q."id"=x."replacementCreditId" AND q."invoiceId"=invoice AND q."amountCents"=p."replacementCents" AND q."createdByIdentityId"=x."actorIdentityId")) END)
   THEN result_state:='EXECUTED'; END IF;
 END IF;
 RETURN QUERY SELECT encode(digest(jsonb_build_array('synthetic-local-adjustment-v1',to_jsonb(f),payments,credits,pr,cr,to_jsonb(x),balance,result_state)::text,'sha256'),'hex'),
   result_state,f."kind",f."originalCents",balance,pc,cc,reversals,x."id";
END $$;

CREATE FUNCTION guard_synthetic_adjustment_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT synthetic_adjustment_scope(NEW."customerAccountId",NEW."invoiceId")
   OR NOT commercial_rehearsal_actor(NEW."customerAccountId",NEW."actorIdentityId",NEW."actorMembershipId",'platform.billing.adjustment.rehearse.seed')
   OR EXISTS(SELECT 1 FROM "CommercialPayment" WHERE "invoiceId"=NEW."invoiceId")
   OR EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" WHERE "invoiceId"=NEW."invoiceId")
 THEN RAISE EXCEPTION 'Isolated empty synthetic adjustment fixture required'; END IF;
 NEW."recordedAt":=CURRENT_TIMESTAMP; RETURN NEW;
END $$;
CREATE FUNCTION guard_synthetic_adjustment_proposal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE f "CommercialSyntheticAdjustmentFixture"%ROWTYPE; prior "CommercialSyntheticAdjustmentProposal"%ROWTYPE; snap record;
BEGIN
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=NEW."fixtureId";
 SELECT * INTO snap FROM synthetic_adjustment_snapshot(f."id",f."customerAccountId",f."invoiceId");
 IF NOT FOUND OR snap."state"<>'READY' OR NEW."revision"<>snap."revision" OR NEW."beforeCents"<>snap."balanceCents"
   OR NEW."afterCents"<>snap."balanceCents"+f."originalCents"-NEW."replacementCents" OR NEW."replacementCents"=f."originalCents"
   OR NEW."actorIdentityId"=f."actorIdentityId"
   OR NOT commercial_rehearsal_actor(f."customerAccountId",NEW."actorIdentityId",NEW."actorMembershipId",'platform.billing.adjustment.rehearse.prepare')
 THEN RAISE EXCEPTION 'Current eligible synthetic proposal required'; END IF;
 SELECT * INTO prior FROM "CommercialSyntheticAdjustmentProposal" WHERE "fixtureId"=f."id" ORDER BY "sequence" DESC LIMIT 1;
 IF NEW."sequence"<>COALESCE(prior."sequence",0)+1 OR (prior."id" IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM "CommercialSyntheticAdjustmentDecision" d LEFT JOIN "CommercialSyntheticAdjustmentRevocation" r ON r."decisionId"=d."id"
   WHERE d."proposalId"=prior."id" AND (d."decision" IN ('RETURN','WITHDRAW') OR r."id" IS NOT NULL)))
 THEN RAISE EXCEPTION 'Prior proposal must be returned, withdrawn or revoked'; END IF;
 NEW."recordedAt":=CURRENT_TIMESTAMP; RETURN NEW;
END $$;
CREATE FUNCTION guard_synthetic_adjustment_decision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "CommercialSyntheticAdjustmentProposal"%ROWTYPE; f "CommercialSyntheticAdjustmentFixture"%ROWTYPE; snap record;
BEGIN
 SELECT * INTO p FROM "CommercialSyntheticAdjustmentProposal" WHERE "id"=NEW."proposalId";
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=p."fixtureId";
 IF NOT synthetic_adjustment_scope(f."customerAccountId",f."invoiceId") OR NEW."revision"<>p."revision"
   OR EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentProposal" n WHERE n."fixtureId"=f."id" AND n."sequence">p."sequence")
 THEN RAISE EXCEPTION 'Current isolated proposal required'; END IF;
 IF NEW."decision"='WITHDRAW' THEN
   IF ROW(NEW."actorIdentityId",NEW."actorMembershipId")<>ROW(p."actorIdentityId",p."actorMembershipId")
     OR NOT commercial_rehearsal_actor(f."customerAccountId",NEW."actorIdentityId",NEW."actorMembershipId",'platform.billing.adjustment.rehearse.prepare')
   THEN RAISE EXCEPTION 'Original preparer withdrawal required'; END IF;
 ELSE
   IF NEW."actorIdentityId" IN (p."actorIdentityId",f."actorIdentityId")
     OR NOT commercial_rehearsal_actor(f."customerAccountId",NEW."actorIdentityId",NEW."actorMembershipId",'platform.billing.adjustment.rehearse.review')
   THEN RAISE EXCEPTION 'Independent synthetic reviewer required'; END IF;
 END IF;
 IF NEW."decision"='APPROVE' THEN
   SELECT * INTO snap FROM synthetic_adjustment_snapshot(f."id",f."customerAccountId",f."invoiceId");
   IF NOT FOUND OR snap."state"<>'READY' OR snap."revision"<>p."revision"
     OR NOT commercial_rehearsal_actor(f."customerAccountId",p."actorIdentityId",p."actorMembershipId",'platform.billing.adjustment.rehearse.prepare')
   THEN RAISE EXCEPTION 'Current unchanged synthetic evidence required'; END IF;
 END IF;
 NEW."recordedAt":=CURRENT_TIMESTAMP; RETURN NEW;
END $$;
CREATE FUNCTION guard_synthetic_adjustment_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d "CommercialSyntheticAdjustmentDecision"%ROWTYPE; p "CommercialSyntheticAdjustmentProposal"%ROWTYPE; f "CommercialSyntheticAdjustmentFixture"%ROWTYPE;
BEGIN
 SELECT * INTO d FROM "CommercialSyntheticAdjustmentDecision" WHERE "id"=NEW."decisionId";
 SELECT * INTO p FROM "CommercialSyntheticAdjustmentProposal" WHERE "id"=d."proposalId";
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=p."fixtureId";
 IF NOT synthetic_adjustment_scope(f."customerAccountId",f."invoiceId") OR d."decision"<>'APPROVE'
   OR ROW(NEW."actorIdentityId",NEW."actorMembershipId")<>ROW(d."actorIdentityId",d."actorMembershipId")
   OR NOT commercial_rehearsal_actor(f."customerAccountId",NEW."actorIdentityId",NEW."actorMembershipId",'platform.billing.adjustment.rehearse.review')
   OR EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentExecution" WHERE "fixtureId"=f."id")
 THEN RAISE EXCEPTION 'Unexecuted approval and original independent reviewer required'; END IF;
 NEW."recordedAt":=CURRENT_TIMESTAMP; RETURN NEW;
END $$;
CREATE FUNCTION guard_synthetic_adjustment_execution() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE f "CommercialSyntheticAdjustmentFixture"%ROWTYPE; p "CommercialSyntheticAdjustmentProposal"%ROWTYPE; d "CommercialSyntheticAdjustmentDecision"%ROWTYPE; snap record;
BEGIN
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=NEW."fixtureId";
 SELECT * INTO snap FROM synthetic_adjustment_snapshot(f."id",f."customerAccountId",f."invoiceId");
 IF NOT FOUND OR snap."state"<>'READY' OR NEW."revision"<>snap."revision" THEN RAISE EXCEPTION 'Ready unchanged synthetic ledger required'; END IF;
 SELECT * INTO p FROM "CommercialSyntheticAdjustmentProposal" WHERE "id"=NEW."proposalId" AND "fixtureId"=f."id";
 SELECT * INTO d FROM "CommercialSyntheticAdjustmentDecision" WHERE "id"=NEW."decisionId" AND "proposalId"=p."id";
 IF d."id" IS NULL OR d."decision"<>'APPROVE' OR d."revision"<>NEW."revision" OR p."revision"<>NEW."revision"
   OR NEW."beforeCents"<>p."beforeCents" OR NEW."afterCents"<>p."afterCents"
   OR EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentRevocation" WHERE "decisionId"=d."id")
   OR EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentProposal" n WHERE n."fixtureId"=f."id" AND n."sequence">p."sequence")
   OR NEW."actorIdentityId" IN (f."actorIdentityId",p."actorIdentityId",d."actorIdentityId")
   OR NOT commercial_rehearsal_actor(f."customerAccountId",p."actorIdentityId",p."actorMembershipId",'platform.billing.adjustment.rehearse.prepare')
   OR NOT commercial_rehearsal_actor(f."customerAccountId",d."actorIdentityId",d."actorMembershipId",'platform.billing.adjustment.rehearse.review')
   OR NOT commercial_rehearsal_actor(f."customerAccountId",NEW."actorIdentityId",NEW."actorMembershipId",'platform.billing.adjustment.rehearse.execute')
   OR (f."kind"='PAYMENT')<>(NEW."paymentReversalId" IS NOT NULL)
   OR ((p."replacementCents">0 AND f."kind"='PAYMENT')<>(NEW."replacementPaymentId" IS NOT NULL))
   OR ((p."replacementCents">0 AND f."kind"='CREDIT')<>(NEW."replacementCreditId" IS NOT NULL))
 THEN RAISE EXCEPTION 'Current non-revoked independent synthetic approval required'; END IF;
 NEW."recordedAt":=CURRENT_TIMESTAMP; RETURN NEW;
END $$;
CREATE FUNCTION guard_synthetic_adjustment_verification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE x "CommercialSyntheticAdjustmentExecution"%ROWTYPE; f "CommercialSyntheticAdjustmentFixture"%ROWTYPE;
 p "CommercialSyntheticAdjustmentProposal"%ROWTYPE; d "CommercialSyntheticAdjustmentDecision"%ROWTYPE; snap record;
BEGIN
 SELECT * INTO x FROM "CommercialSyntheticAdjustmentExecution" WHERE "id"=NEW."executionId";
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=x."fixtureId";
 SELECT * INTO p FROM "CommercialSyntheticAdjustmentProposal" WHERE "id"=x."proposalId";
 SELECT * INTO d FROM "CommercialSyntheticAdjustmentDecision" WHERE "id"=x."decisionId";
 SELECT * INTO snap FROM synthetic_adjustment_snapshot(f."id",f."customerAccountId",f."invoiceId");
 IF NOT FOUND OR snap."state"<>'EXECUTED' OR snap."revision"<>NEW."revision" OR snap."balanceCents"<>NEW."balanceCents"
   OR NEW."actorIdentityId" IN (f."actorIdentityId",p."actorIdentityId",d."actorIdentityId",x."actorIdentityId")
   OR NOT commercial_rehearsal_actor(f."customerAccountId",NEW."actorIdentityId",NEW."actorMembershipId",'platform.billing.adjustment.rehearse.verify')
 THEN RAISE EXCEPTION 'Independent exact executed synthetic ledger verification required'; END IF;
 NEW."recordedAt":=CURRENT_TIMESTAMP; RETURN NEW;
END $$;

-- Normal posting APIs cannot create or reverse tagged local adjustment entries.
-- On the isolated fixture invoice even untagged posting is forbidden.
CREATE FUNCTION guard_synthetic_adjustment_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE f "CommercialSyntheticAdjustmentFixture"%ROWTYPE; x "CommercialSyntheticAdjustmentExecution"%ROWTYPE; p "CommercialSyntheticAdjustmentProposal"%ROWTYPE;
 expected_original uuid; expected_replacement uuid;
BEGIN
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "invoiceId"=NEW."invoiceId";
 IF NOT FOUND THEN
   IF left(NEW."reference",27)='synthetic-local-adjustment:' OR EXISTS(SELECT 1 FROM "CommercialInvoice" WHERE "id"=NEW."invoiceId" AND "reason"='Synthetic local accounting adjustment')
   THEN RAISE EXCEPTION 'Synthetic ledger reservation required'; END IF; RETURN NEW;
 END IF;
 IF NOT synthetic_adjustment_scope(f."customerAccountId",f."invoiceId") OR NEW."reason"<>'Synthetic local accounting adjustment'
 THEN RAISE EXCEPTION 'Isolated synthetic ledger required'; END IF;
 IF TG_TABLE_NAME='CommercialPayment' THEN
   IF f."kind"<>'PAYMENT' OR NEW."method"<>'OTHER' OR NEW."receivedAt"<>CURRENT_TIMESTAMP THEN RAISE EXCEPTION 'Exact isolated synthetic local payment required'; END IF;
   expected_original:=f."originalPaymentId";
 ELSE
   IF f."kind"<>'CREDIT' THEN RAISE EXCEPTION 'Exact isolated synthetic credit required'; END IF;
   expected_original:=f."originalCreditId";
 END IF;
 IF NEW."id"=expected_original AND NEW."amountCents"=f."originalCents" AND NEW."createdByIdentityId"=f."actorIdentityId"
   AND NEW."reference"='synthetic-local-adjustment:'||f."id"::text||':original' THEN RETURN NEW; END IF;
 SELECT * INTO x FROM "CommercialSyntheticAdjustmentExecution" WHERE "fixtureId"=f."id";
 SELECT * INTO p FROM "CommercialSyntheticAdjustmentProposal" WHERE "id"=x."proposalId";
 expected_replacement:=CASE WHEN f."kind"='PAYMENT' THEN x."replacementPaymentId" ELSE x."replacementCreditId" END;
 IF NEW."id"=expected_replacement AND NEW."amountCents"=p."replacementCents" AND NEW."createdByIdentityId"=x."actorIdentityId"
   AND NEW."reference"='synthetic-local-adjustment:'||f."id"::text||':replacement' THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Exact synthetic posting reservation required';
END $$;
CREATE FUNCTION guard_synthetic_adjustment_reversal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE invoice uuid; original uuid; f "CommercialSyntheticAdjustmentFixture"%ROWTYPE; x "CommercialSyntheticAdjustmentExecution"%ROWTYPE;
BEGIN
 IF TG_TABLE_NAME='CommercialPaymentReversal' THEN
   original:=NEW."paymentId"; SELECT "invoiceId" INTO invoice FROM "CommercialPayment" WHERE "id"=original;
 ELSE
   original:=NEW."creditId"; SELECT "invoiceId" INTO invoice FROM "CommercialInvoiceCredit" WHERE "id"=original;
 END IF;
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "invoiceId"=invoice;
 IF NOT FOUND THEN RETURN NEW; END IF;
 SELECT * INTO x FROM "CommercialSyntheticAdjustmentExecution" WHERE "fixtureId"=f."id";
 IF x."id" IS NULL OR NOT synthetic_adjustment_scope(f."customerAccountId",invoice)
   OR NEW."reason"<>'Synthetic local accounting adjustment' OR NEW."createdByIdentityId"<>x."actorIdentityId"
   OR (TG_TABLE_NAME='CommercialPaymentReversal' AND (NEW."id" IS DISTINCT FROM x."paymentReversalId" OR original IS DISTINCT FROM f."originalPaymentId"))
   OR (TG_TABLE_NAME='CommercialCreditReversal' AND (NEW."id" IS DISTINCT FROM x."creditReversalId" OR original IS DISTINCT FROM f."originalCreditId"))
 THEN RAISE EXCEPTION 'Exact approved synthetic reversal reservation required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER synthetic_adjustment_payment_entry BEFORE INSERT ON "CommercialPayment" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_entry();
CREATE TRIGGER synthetic_adjustment_credit_entry BEFORE INSERT ON "CommercialInvoiceCredit" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_entry();
CREATE TRIGGER synthetic_adjustment_payment_reversal BEFORE INSERT ON "CommercialPaymentReversal" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_reversal();
CREATE TRIGGER synthetic_adjustment_credit_reversal BEFORE INSERT ON "CommercialCreditReversal" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_reversal();

-- Never map, export or enroll these isolated fixtures. Scope checks additionally
-- refuse any pre-existing external relationship.
CREATE FUNCTION guard_synthetic_adjustment_external_link() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE blocked boolean:=false;
BEGIN
 IF TG_TABLE_NAME IN ('CommercialAccountingCustomerMap','HostedSandboxEnrollment') THEN
   SELECT EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentFixture" WHERE "customerAccountId"=NEW."customerAccountId") INTO blocked;
 ELSIF TG_TABLE_NAME IN ('CommercialAccountingInvoiceMap','HostedSandboxCheckoutReservation') THEN
   SELECT EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentFixture" WHERE "invoiceId"=NEW."invoiceId") INTO blocked;
 ELSIF TG_TABLE_NAME='CommercialAccountingPaymentMap' THEN
   SELECT EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentFixture" f JOIN "CommercialPayment" p ON p."invoiceId"=f."invoiceId" WHERE p."id"=NEW."paymentId") INTO blocked;
 ELSIF TG_TABLE_NAME='CommercialAccountingCreditMap' THEN
   SELECT EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentFixture" f JOIN "CommercialInvoiceCredit" c ON c."invoiceId"=f."invoiceId" WHERE c."id"=NEW."creditId") INTO blocked;
 ELSE
   SELECT EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentFixture" f WHERE NEW."sourceKey" IN (f."customerAccountId"::text,f."invoiceId"::text)
     OR EXISTS(SELECT 1 FROM "CommercialPayment" p WHERE p."invoiceId"=f."invoiceId" AND p."id"::text=NEW."sourceKey")
     OR EXISTS(SELECT 1 FROM "CommercialInvoiceCredit" c WHERE c."invoiceId"=f."invoiceId" AND c."id"::text=NEW."sourceKey")) INTO blocked;
 END IF;
 IF blocked THEN RAISE EXCEPTION 'Synthetic adjustment fixture cannot be externally linked'; END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['CommercialAccountingCustomerMap','CommercialAccountingInvoiceMap','CommercialAccountingPaymentMap','CommercialAccountingCreditMap','CommercialAccountingSyncJob','HostedSandboxEnrollment','HostedSandboxCheckoutReservation'] LOOP
 EXECUTE format('CREATE TRIGGER synthetic_adjustment_no_external_link BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_external_link()',t);
 END LOOP;
END $$;

-- Each transition and its exact ledger effects commit with an attributable audit.
CREATE FUNCTION require_synthetic_adjustment_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE f "CommercialSyntheticAdjustmentFixture"%ROWTYPE; snap record; entity uuid:=NEW."id"; action_key text; expected jsonb;
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'CommercialSyntheticAdjustmentFixture' THEN
   SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=NEW."id";
   SELECT * INTO snap FROM synthetic_adjustment_snapshot(f."id",f."customerAccountId",f."invoiceId");
   IF NOT FOUND OR snap."state"<>'READY' THEN RAISE EXCEPTION 'Atomic exact original synthetic entry required'; END IF;
   action_key:='accounting.synthetic-adjustment.fixture'; expected:=jsonb_build_object('fixtureId',f."id"::text,'originalPaymentId',f."originalPaymentId",'originalCreditId',f."originalCreditId");
 WHEN 'CommercialSyntheticAdjustmentProposal' THEN
   action_key:='accounting.synthetic-adjustment.proposed'; expected:=jsonb_build_object('fixtureId',NEW."fixtureId"::text,'revision',NEW."revision",'beforeCents',NEW."beforeCents",'afterCents',NEW."afterCents");
 WHEN 'CommercialSyntheticAdjustmentDecision' THEN
   action_key:='accounting.synthetic-adjustment.decided'; expected:=jsonb_build_object('proposalId',NEW."proposalId"::text,'revision',NEW."revision",'decision',NEW."decision");
 WHEN 'CommercialSyntheticAdjustmentRevocation' THEN
   action_key:='accounting.synthetic-adjustment.revoked'; expected:=jsonb_build_object('decisionId',NEW."decisionId"::text);
 WHEN 'CommercialSyntheticAdjustmentExecution' THEN
   SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=NEW."fixtureId";
   SELECT * INTO snap FROM synthetic_adjustment_snapshot(f."id",f."customerAccountId",f."invoiceId");
   IF NOT FOUND OR snap."state"<>'EXECUTED' OR snap."executionId"<>NEW."id" THEN RAISE EXCEPTION 'Atomic exact synthetic reversal/replacement required'; END IF;
   action_key:='accounting.synthetic-adjustment.executed'; expected:=jsonb_build_object('fixtureId',NEW."fixtureId"::text,'proposalId',NEW."proposalId"::text,'decisionId',NEW."decisionId"::text,
     'revision',NEW."revision",'beforeCents',NEW."beforeCents",'afterCents',NEW."afterCents",'paymentReversalId',NEW."paymentReversalId",'creditReversalId',NEW."creditReversalId",
     'replacementPaymentId',NEW."replacementPaymentId",'replacementCreditId',NEW."replacementCreditId");
 ELSE
   action_key:='accounting.synthetic-adjustment.verified'; expected:=jsonb_build_object('executionId',NEW."executionId"::text,'revision',NEW."revision",'balanceCents',NEW."balanceCents");
 END CASE;
 IF (SELECT count(*) FROM "PlatformAuditEvent" a WHERE a."entityId"=entity AND a."entityType"=TG_TABLE_NAME AND a."action"=action_key
   AND a."actorIdentityId"=NEW."actorIdentityId" AND a."actorMembershipId"=NEW."actorMembershipId"
   AND a."metadata" @> (expected||jsonb_build_object('livePaymentsEnabled',false,'providerRequestsMade',false,'syntheticOnly',true)))<>1
 THEN RAISE EXCEPTION 'Attributable atomic synthetic adjustment audit required'; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER synthetic_adjustment_fixture_guard BEFORE INSERT ON "CommercialSyntheticAdjustmentFixture" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_fixture();
CREATE TRIGGER synthetic_adjustment_proposal_guard BEFORE INSERT ON "CommercialSyntheticAdjustmentProposal" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_proposal();
CREATE TRIGGER synthetic_adjustment_decision_guard BEFORE INSERT ON "CommercialSyntheticAdjustmentDecision" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_decision();
CREATE TRIGGER synthetic_adjustment_revocation_guard BEFORE INSERT ON "CommercialSyntheticAdjustmentRevocation" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_revocation();
CREATE TRIGGER synthetic_adjustment_execution_guard BEFORE INSERT ON "CommercialSyntheticAdjustmentExecution" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_execution();
CREATE TRIGGER synthetic_adjustment_verification_guard BEFORE INSERT ON "CommercialSyntheticAdjustmentVerification" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_verification();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['CommercialSyntheticAdjustmentFixture','CommercialSyntheticAdjustmentProposal','CommercialSyntheticAdjustmentDecision','CommercialSyntheticAdjustmentRevocation','CommercialSyntheticAdjustmentExecution','CommercialSyntheticAdjustmentVerification'] LOOP
 EXECUTE format('CREATE TRIGGER synthetic_adjustment_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 EXECUTE format('CREATE TRIGGER synthetic_adjustment_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation()',t);
 EXECUTE format('CREATE CONSTRAINT TRIGGER synthetic_adjustment_audit AFTER INSERT ON %I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_synthetic_adjustment_audit()',t);
 END LOOP;
END $$;
