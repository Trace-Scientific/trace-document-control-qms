-- Match the existing 50-character Organization login-code constraint.
-- The earlier longer marker could not be created; no applied migration is edited.

CREATE OR REPLACE FUNCTION commercial_rehearsal_invoice(invoice uuid, account uuid) RETURNS boolean LANGUAGE plpgsql AS $$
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
 AND o."loginCode"='settle-'||account::text AND o."active"=true
 AND NOT EXISTS(SELECT 1 FROM "HostedSandboxEnrollment" x WHERE x."customerAccountId"=account)
 AND NOT EXISTS(SELECT 1 FROM "HostedSandboxCheckoutReservation" x WHERE x."invoiceId"=invoice)
 FOR UPDATE OF i,a,o;
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION commercial_rehearsal_notice_snapshot(account uuid)
 RETURNS TABLE("contactVersion" integer,"contactDigest" text,"recipientHashes" text[],"initialState" text) LANGUAGE plpgsql AS $$
DECLARE contact jsonb; v integer; hashes text[]; invalid boolean;
BEGIN
 IF NOT commercial_rehearsal_database() OR NOT EXISTS(SELECT 1 FROM "CustomerAccount" a JOIN "Organization" o ON o."id"=a."organizationId" WHERE a."id"=account AND a."legalName"='Synthetic commercial settlement rehearsal' AND o."loginCode"='settle-'||account::text AND NOT EXISTS(SELECT 1 FROM "HostedSandboxEnrollment" x WHERE x."customerAccountId"=account)) THEN RAISE EXCEPTION 'Synthetic contact scope required'; END IF;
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
