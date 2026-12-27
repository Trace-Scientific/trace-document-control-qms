-- Keep every cancelled successor and its proposal, history and reason.
-- Only never-activated, never-invoiced pending successors may be replaced.
ALTER TABLE "Subscription"
 ADD COLUMN "replacesCancelledSuccessorId" uuid REFERENCES "Subscription"("id") ON DELETE RESTRICT,
 ADD CONSTRAINT "Subscription_replacement_requires_lineage" CHECK (
   "replacesCancelledSuccessorId" IS NULL OR
   ("predecessorSubscriptionId" IS NOT NULL AND "replacesCancelledSuccessorId"<>"id"
    AND "replacesCancelledSuccessorId"<>"predecessorSubscriptionId"));
CREATE UNIQUE INDEX "Subscription_replacesCancelledSuccessorId_key"
 ON "Subscription"("replacesCancelledSuccessorId");
CREATE UNIQUE INDEX "Subscription_one_non_cancelled_successor"
 ON "Subscription"("predecessorSubscriptionId")
 WHERE "predecessorSubscriptionId" IS NOT NULL AND "status"<>'CANCELLED';
CREATE INDEX "Subscription_predecessor_history_idx" ON "Subscription"("predecessorSubscriptionId");
DROP INDEX "Subscription_predecessorSubscriptionId_key";

-- Require complete attributable creation and pending cancellation history.
-- Any additional change, missing history, invoice, amendment or downstream
-- contract holds the record for manual review rather than guessing eligibility.
CREATE FUNCTION subscription_cancelled_successor_replaceable(subscription_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
   SELECT 1 FROM "Subscription" s
   WHERE s."id"=subscription_id AND s."status"='CANCELLED'
     AND s."predecessorSubscriptionId" IS NOT NULL AND s."commercialProposalId" IS NOT NULL
     AND (SELECT count(*) FROM "SubscriptionChange" c WHERE c."subscriptionId"=s."id")=2
     AND (SELECT count(*) FROM "SubscriptionChange" c WHERE c."subscriptionId"=s."id"
          AND c."fromStatus" IS NULL AND c."toStatus"='PENDING')=1
     AND (SELECT count(*) FROM "SubscriptionChange" c WHERE c."subscriptionId"=s."id"
          AND c."fromStatus"='PENDING' AND c."toStatus"='CANCELLED')=1
     AND NOT EXISTS(SELECT 1 FROM "CommercialInvoice" i WHERE i."subscriptionId"=s."id")
     AND NOT EXISTS(SELECT 1 FROM "SubscriptionSeatAmendment" a WHERE a."subscriptionId"=s."id")
     AND NOT EXISTS(SELECT 1 FROM "Subscription" child WHERE child."predecessorSubscriptionId"=s."id")
 );
$$;

CREATE FUNCTION enforce_subscription_successor_replacement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF OLD."predecessorSubscriptionId" IS NOT NULL AND OLD."status"='CANCELLED' AND NEW."status"<>OLD."status"
   THEN RAISE EXCEPTION 'Cancelled successor status is terminal'; END IF;
   IF NEW."replacesCancelledSuccessorId" IS DISTINCT FROM OLD."replacesCancelledSuccessorId"
   THEN RAISE EXCEPTION 'Cancelled successor replacement lineage is immutable'; END IF;
   RETURN NEW;
 END IF;
 IF NEW."predecessorSubscriptionId" IS NULL THEN RETURN NEW; END IF;
 -- Serialize every successor insertion on the immutable predecessor, including
 -- direct database writers. Existing lineage trigger validates its boundary.
 PERFORM 1 FROM "Subscription" WHERE "id"=NEW."predecessorSubscriptionId" FOR UPDATE;
 IF EXISTS(SELECT 1 FROM "Subscription" WHERE "predecessorSubscriptionId"=NEW."predecessorSubscriptionId") THEN
   IF NEW."status"<>'PENDING' OR NEW."replacesCancelledSuccessorId" IS NULL THEN
     RAISE EXCEPTION 'Explicit pending replacement of cancelled successor required';
   END IF;
   PERFORM 1 FROM "Subscription" s
     WHERE s."id"=NEW."replacesCancelledSuccessorId"
       AND s."predecessorSubscriptionId"=NEW."predecessorSubscriptionId"
       AND s."customerAccountId"=NEW."customerAccountId"
     FOR UPDATE;
   IF NOT FOUND OR EXISTS(
     SELECT 1 FROM "Subscription" s
     WHERE s."predecessorSubscriptionId"=NEW."predecessorSubscriptionId"
       AND NOT subscription_cancelled_successor_replaceable(s."id"))
     OR EXISTS(SELECT 1 FROM "Subscription" s WHERE s."replacesCancelledSuccessorId"=NEW."replacesCancelledSuccessorId")
   THEN RAISE EXCEPTION 'Cancelled successor is not eligible for replacement'; END IF;
 ELSE
   IF NEW."replacesCancelledSuccessorId" IS NOT NULL THEN
     RAISE EXCEPTION 'No cancelled successor exists for this predecessor';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Subscription_successor_replacement"
 BEFORE INSERT OR UPDATE ON "Subscription" FOR EACH ROW EXECUTE FUNCTION enforce_subscription_successor_replacement();
