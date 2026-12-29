CREATE FUNCTION protect_billing_contact_change_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Billing contact change history is append-only';
END;
$$;
CREATE TRIGGER "ClientBillingContactChange_immutable"
BEFORE UPDATE OR DELETE ON "ClientBillingContactChange" FOR EACH ROW EXECUTE FUNCTION protect_billing_contact_change_history();
