CREATE TABLE "CommercialAccountingInvoiceAdoptionWithdrawal" (
  "authorizationId" uuid PRIMARY KEY REFERENCES "CommercialAccountingInvoiceAdoptionAuthorization"("id") ON DELETE RESTRICT,
  "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
  "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
  "reason" text NOT NULL CHECK (char_length(regexp_replace("reason", '^[[:space:]]+|[[:space:]]+$', '', 'g')) BETWEEN 1 AND 1000),
  "withdrawnAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION guard_accounting_invoice_adoption_withdrawal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Adoption intent withdrawals are immutable';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "PlatformMembership"
    WHERE "id" = NEW."actorMembershipId" AND "identityId" = NEW."actorIdentityId"
  ) THEN
    RAISE EXCEPTION 'Withdrawal membership does not match actor';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER accounting_invoice_adoption_withdrawal_guard
BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAccountingInvoiceAdoptionWithdrawal"
FOR EACH ROW EXECUTE FUNCTION guard_accounting_invoice_adoption_withdrawal();
