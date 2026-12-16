ALTER TABLE "Subscription"
  ADD COLUMN "commercialProposalId" UUID REFERENCES "TraceQmsCommercialProposal"("id") ON DELETE RESTRICT;

CREATE UNIQUE INDEX "Subscription_commercialProposalId_key" ON "Subscription"("commercialProposalId");

CREATE FUNCTION prevent_subscription_proposal_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."commercialProposalId" IS DISTINCT FROM OLD."commercialProposalId"
    OR (OLD."commercialProposalId" IS NOT NULL AND NEW."planVersionId" IS DISTINCT FROM OLD."planVersionId") THEN
    RAISE EXCEPTION 'A subscription linked to an approved proposal keeps its proposal and plan version';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Subscription_proposal_immutable"
BEFORE UPDATE OF "commercialProposalId", "planVersionId" ON "Subscription"
FOR EACH ROW EXECUTE FUNCTION prevent_subscription_proposal_change();
