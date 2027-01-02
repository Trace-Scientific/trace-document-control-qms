-- Collection responsibility is recorded on the same immutable review revision.
-- Legacy observations retain NULL ownership; operators can explicitly assign
-- a subsequent revision without rewriting history.
ALTER TABLE "CommercialInvoiceCollectionReview"
  ADD COLUMN "ownerMembershipId" uuid REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT;

CREATE FUNCTION commercial_collection_owner_eligible(membership_id uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM "PlatformMembership" pm JOIN "PlatformIdentity" pi ON pi."id"=pm."identityId"
    JOIN "User" u ON u."id"=pi."sourceUserId"
    WHERE pm."id"=membership_id AND u."status"='ACTIVE' AND pm."status"='ACTIVE' AND pi."status"='ACTIVE'
      AND 2=(SELECT count(DISTINCT pp."key") FROM "PlatformMembershipRole" pmr
        JOIN "PlatformRolePermission" prp ON prp."roleId"=pmr."roleId"
        JOIN "PlatformPermission" pp ON pp."id"=prp."permissionId"
        WHERE pmr."membershipId"=pm."id" AND pp."key" IN ('platform.subscription.read','platform.subscription.manage'))
  )
$$;

CREATE FUNCTION enforce_collection_review_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."ownerMembershipId" IS NULL OR NOT commercial_collection_owner_eligible(NEW."ownerMembershipId")
  THEN RAISE EXCEPTION 'Eligible collection owner required'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "CommercialInvoiceCollectionReview_owner_guard" BEFORE INSERT ON "CommercialInvoiceCollectionReview"
  FOR EACH ROW EXECUTE FUNCTION enforce_collection_review_owner();
