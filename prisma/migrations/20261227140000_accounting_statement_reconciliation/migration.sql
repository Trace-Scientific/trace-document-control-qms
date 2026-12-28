-- Manual sandbox statement evidence only. No settlement, mapping or provider mutations.
CREATE TABLE "CommercialAccountingStatementComparison" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "connectionId" uuid NOT NULL REFERENCES "CommercialAccountingConnection"("id") ON DELETE RESTRICT,
  "customerAccountId" uuid NOT NULL REFERENCES "CustomerAccount"("id") ON DELETE RESTRICT,
  "submissionKey" uuid NOT NULL UNIQUE,
  "sourceLabel" text NOT NULL CHECK (length(btrim("sourceLabel")) BETWEEN 1 AND 120),
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "coverage" text NOT NULL CHECK ("coverage" IN ('PROVIDED_ROWS','COMPLETE_MAPPED_CUSTOMER')),
  "sourceDigest" text NOT NULL CHECK ("sourceDigest" ~ '^[a-f0-9]{64}$'),
  "comparisonDigest" text NOT NULL CHECK ("comparisonDigest" ~ '^[a-f0-9]{64}$'),
  "sourceCount" integer NOT NULL CHECK ("sourceCount" BETWEEN 1 AND 2000),
  "rowCount" integer NOT NULL CHECK ("rowCount" BETWEEN "sourceCount" AND 6000),
  "exceptionCount" integer NOT NULL CHECK ("exceptionCount" BETWEEN 0 AND "rowCount"),
  "result" jsonb NOT NULL CHECK (jsonb_typeof("result")='object' AND jsonb_typeof("result"->'rows') IS NOT DISTINCT FROM 'array'
    AND jsonb_array_length("result"->'rows')="rowCount"),
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CommercialAccountingStatementComparison_scope" ON "CommercialAccountingStatementComparison" ("connectionId","customerAccountId","recordedAt" DESC,"id");

CREATE TABLE "CommercialAccountingStatementReview" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "comparisonId" uuid NOT NULL REFERENCES "CommercialAccountingStatementComparison"("id") ON DELETE RESTRICT,
  "rowOrdinal" integer NOT NULL CHECK ("rowOrdinal" BETWEEN 1 AND 6000),
  "sequence" integer NOT NULL CHECK ("sequence">0),
  "submissionKey" uuid NOT NULL UNIQUE,
  "action" text NOT NULL CHECK ("action" IN ('OBSERVE','FOLLOW_UP','PROPOSE_PLAN','APPROVE_PLAN','RETURN_PLAN','WITHDRAW_PLAN')),
  "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
  "dueAt" timestamptz,
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("comparisonId","rowOrdinal","sequence"),
  CHECK (("action" IN ('FOLLOW_UP','PROPOSE_PLAN','APPROVE_PLAN'))=("dueAt" IS NOT NULL)),
  CHECK ("dueAt" IS NULL OR "dueAt">"recordedAt")
);

CREATE FUNCTION accounting_statement_reviewer_active(identity_id uuid, membership_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM "PlatformIdentity" pi JOIN "PlatformMembership" pm ON pm."identityId"=pi."id"
    WHERE pi."id"=identity_id AND pm."id"=membership_id AND pi."status"='ACTIVE' AND pm."status"='ACTIVE'
      AND 2=(SELECT count(DISTINCT pp."key") FROM "PlatformMembershipRole" pmr
        JOIN "PlatformRolePermission" prp ON prp."roleId"=pmr."roleId"
        JOIN "PlatformPermission" pp ON pp."id"=prp."permissionId"
        WHERE pmr."membershipId"=pm."id" AND pp."key" IN ('platform.subscription.read','platform.subscription.manage'))
  )
$$;

CREATE FUNCTION enforce_accounting_statement_comparison() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE exceptions integer; supplied integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "CommercialAccountingConnection" WHERE "id"=NEW."connectionId"
    AND "provider"='QUICKBOOKS_ONLINE' AND "environment"='SANDBOX')
    OR NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId")
  THEN RAISE EXCEPTION 'Active sandbox accounting reviewer required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "CommercialAccountingCustomerMap" WHERE "connectionId"=NEW."connectionId"
    AND "customerAccountId"=NEW."customerAccountId") THEN RAISE EXCEPTION 'Mapped sandbox customer required'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW."result"->'rows') WITH ORDINALITY AS r(item,ord)
    WHERE (r.item->>'ordinal')::integer IS DISTINCT FROM r.ord::integer
      OR jsonb_typeof(r.item->'flags') IS DISTINCT FROM 'array'
      OR COALESCE(r.item->>'kind','') NOT IN ('INVOICE','PAYMENT','CREDIT')
      OR COALESCE(r.item->>'referenceDigest','') !~ '^[a-f0-9]{64}$'
      OR (r.item->>'invoiceId' IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "CommercialInvoice" i WHERE i."id"::text=r.item->>'invoiceId' AND i."customerAccountId"=NEW."customerAccountId"))) THEN RAISE EXCEPTION 'Invalid statement row evidence'; END IF;
  SELECT count(*) FILTER (WHERE jsonb_array_length(r.item->'flags')>0),count(*) FILTER (WHERE r.item->>'sourceLine' IS NOT NULL)
    INTO exceptions,supplied FROM jsonb_array_elements(NEW."result"->'rows') r(item);
  IF exceptions<>NEW."exceptionCount" OR supplied<>NEW."sourceCount" THEN RAISE EXCEPTION 'Invalid statement evidence count'; END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingStatementComparison_guard" BEFORE INSERT ON "CommercialAccountingStatementComparison"
  FOR EACH ROW EXECUTE FUNCTION enforce_accounting_statement_comparison();

CREATE FUNCTION enforce_accounting_statement_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE evidence jsonb; prior "CommercialAccountingStatementReview"%ROWTYPE;
BEGIN
  SELECT "result"->'rows'->(NEW."rowOrdinal"-1) INTO evidence FROM "CommercialAccountingStatementComparison"
    WHERE "id"=NEW."comparisonId" FOR UPDATE;
  IF NOT FOUND OR evidence IS NULL OR jsonb_array_length(evidence->'flags')=0
    OR NOT accounting_statement_reviewer_active(NEW."actorIdentityId",NEW."actorMembershipId")
  THEN RAISE EXCEPTION 'Current sandbox statement exception and active reviewer required'; END IF;
  SELECT * INTO prior FROM "CommercialAccountingStatementReview" WHERE "comparisonId"=NEW."comparisonId"
    AND "rowOrdinal"=NEW."rowOrdinal" ORDER BY "sequence" DESC LIMIT 1;
  IF NEW."sequence"<>COALESCE(prior."sequence",0)+1 THEN RAISE EXCEPTION 'Current statement review sequence required'; END IF;
  IF prior."action"='PROPOSE_PLAN' THEN
    IF NEW."action" IN ('APPROVE_PLAN','RETURN_PLAN') THEN
      IF prior."actorIdentityId"=NEW."actorIdentityId" THEN RAISE EXCEPTION 'Independent plan reviewer required'; END IF;
    ELSIF NEW."action"='WITHDRAW_PLAN' THEN
      IF prior."actorIdentityId"<>NEW."actorIdentityId" THEN RAISE EXCEPTION 'Plan proposer must withdraw'; END IF;
    ELSE RAISE EXCEPTION 'Pending plan requires decision or withdrawal';
    END IF;
  ELSIF NEW."action" NOT IN ('OBSERVE','FOLLOW_UP','PROPOSE_PLAN') THEN
    RAISE EXCEPTION 'Pending correction plan required';
  END IF;
  NEW."recordedAt" := CURRENT_TIMESTAMP;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAccountingStatementReview_guard" BEFORE INSERT ON "CommercialAccountingStatementReview"
  FOR EACH ROW EXECUTE FUNCTION enforce_accounting_statement_review();
CREATE FUNCTION reject_accounting_statement_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Accounting statement comparison and review history are append-only'; END $$;
CREATE TRIGGER "CommercialAccountingStatementComparison_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingStatementComparison"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_statement_mutation();
CREATE TRIGGER "CommercialAccountingStatementReview_immutable" BEFORE UPDATE OR DELETE ON "CommercialAccountingStatementReview"
  FOR EACH ROW EXECUTE FUNCTION reject_accounting_statement_mutation();
