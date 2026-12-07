ALTER TABLE "Subscription"
  ADD COLUMN "predecessorSubscriptionId" UUID REFERENCES "Subscription"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "Subscription_successor_requires_proposal"
    CHECK ("predecessorSubscriptionId" IS NULL OR
      ("commercialProposalId" IS NOT NULL AND "predecessorSubscriptionId" <> "id"));

CREATE UNIQUE INDEX "Subscription_predecessorSubscriptionId_key"
  ON "Subscription"("predecessorSubscriptionId");

CREATE FUNCTION enforce_subscription_successor_lineage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."predecessorSubscriptionId" IS DISTINCT FROM OLD."predecessorSubscriptionId"
      OR (OLD."predecessorSubscriptionId" IS NOT NULL AND
        (NEW."customerAccountId" IS DISTINCT FROM OLD."customerAccountId"
         OR NEW."startsAt" IS DISTINCT FROM OLD."startsAt"
         OR NEW."endsAt" IS DISTINCT FROM OLD."endsAt")) THEN
      RAISE EXCEPTION 'Successor subscription lineage and term are immutable';
    END IF;
    IF (NEW."customerAccountId" IS DISTINCT FROM OLD."customerAccountId"
      OR NEW."endsAt" IS DISTINCT FROM OLD."endsAt")
      AND EXISTS (SELECT 1 FROM "Subscription" WHERE "predecessorSubscriptionId" = OLD."id") THEN
      RAISE EXCEPTION 'A predecessor with a successor keeps its customer and term end';
    END IF;
  ELSIF NEW."predecessorSubscriptionId" IS NOT NULL THEN
    PERFORM 1 FROM "Subscription" p
      WHERE p."id" = NEW."predecessorSubscriptionId"
        AND p."customerAccountId" = NEW."customerAccountId"
        AND p."commercialProposalId" IS NOT NULL
        AND p."endsAt" = NEW."startsAt"
        AND p."status" IN ('ACTIVE', 'EXPIRED')
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Successor requires a matching eligible predecessor and contiguous term';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Subscription_successor_lineage"
BEFORE INSERT OR UPDATE ON "Subscription"
FOR EACH ROW EXECUTE FUNCTION enforce_subscription_successor_lineage();
