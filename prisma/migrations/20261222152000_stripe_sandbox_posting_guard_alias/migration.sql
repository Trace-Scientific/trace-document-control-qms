-- Preserve the original migration; avoid colliding with PL/pgSQL OLD trigger record.
CREATE OR REPLACE FUNCTION guard_stripe_sandbox_ledger_posting() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "HostedSandboxCheckoutReservation"; p "StripeSandboxSettlementProposal"; prior "StripeSandboxLedgerPosting"; confirmer uuid; collector uuid;
BEGIN
 SELECT * INTO r FROM "HostedSandboxCheckoutReservation" WHERE "id"=NEW."requestId" FOR UPDATE;
 IF NOT FOUND OR r."provider"<>'stripe' OR NEW."invoiceRevision"<>r."revision" OR NEW."originalCents"<>r."amountCents" OR r."organizationId"<>NEW."organizationId" OR r."customerAccountId"<>NEW."customerAccountId" OR r."userId"<>NEW."ownerUserId" THEN
   RAISE EXCEPTION 'Exact scoped sandbox reservation required';
 END IF;
 PERFORM 1 FROM "HostedSandboxEnrollment" e JOIN "CustomerAccount" ca ON ca."id"=e."customerAccountId" JOIN "Organization" o ON o."id"=ca."organizationId"
 WHERE e."provider"=r."provider" AND e."providerAccountId"=r."providerAccountId" AND e."customerAccountId"=r."customerAccountId" AND ca."status"='ACTIVE' AND o."active" AND ca."organizationId"=r."organizationId" FOR UPDATE OF e,ca;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM "HostedSandboxEnrollmentRevocation" v WHERE v."provider"=r."provider" AND v."providerAccountId"=r."providerAccountId" AND v."customerAccountId"=r."customerAccountId") THEN RAISE EXCEPTION 'Active sandbox enrollment required'; END IF;
 PERFORM 1 FROM "CommercialInvoice" i WHERE i."id"=r."invoiceId" AND i."customerAccountId"=r."customerAccountId" AND i."status"='ISSUED' AND i."currency"=r."currency" FOR UPDATE;
 IF NOT FOUND OR commercial_invoice_remaining(r."invoiceId") IS DISTINCT FROM r."amountCents"::bigint THEN RAISE EXCEPTION 'Unchanged invoice required'; END IF;
 SELECT a."actorUserId" INTO collector FROM "StripeSandboxFinancialAttempt" a JOIN "StripeSandboxFinancialObservation" o ON o."attemptId"=a."id"
 WHERE a."id"=NEW."attemptId" AND a."requestId"=r."id" AND o."kind"='OBSERVED' AND o."createdAt">clock_timestamp()-interval '15 minutes'
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxFinancialAttempt" n WHERE n."requestId"=a."requestId" AND n."ordinal">a."ordinal");
 IF NOT FOUND THEN RAISE EXCEPTION 'Current fresh observed evidence required'; END IF;
 SELECT j."actorUserId" INTO confirmer FROM "StripeSandboxSettlementConfirmation" j WHERE j."requestId"=r."id" AND j."proposalId"=NEW."confirmationId"
 AND NOT EXISTS(SELECT 1 FROM "StripeSandboxSettlementConfirmation" n WHERE n."requestId"=j."requestId" AND n."ordinal">j."ordinal");
 IF NOT FOUND THEN RAISE EXCEPTION 'Latest confirmed rehearsal required'; END IF;
 SELECT * INTO p FROM "StripeSandboxSettlementProposal" WHERE "id"=NEW."confirmationId";
 IF NEW."actorUserId" IN (r."userId",collector,p."collectorUserId",p."proposerUserId",confirmer)
 OR NOT stripe_sandbox_financial_has_grant(r."organizationId",NEW."actorUserId",'billing.sandbox.financial.post')
 OR NOT stripe_sandbox_financial_has_grant(r."organizationId",p."proposerUserId",'billing.sandbox.financial.approve')
 OR NOT stripe_sandbox_financial_has_grant(r."organizationId",confirmer,'billing.sandbox.financial.rehearse')
 OR NEW."capturedCents"<>p."capturedCents" OR NEW."refundedCents"<>p."refundedCents" OR NEW."disputedLossCents"<>p."disputedLossCents" OR NEW."netCents"<>p."netCents" THEN
   RAISE EXCEPTION 'Independent sandbox poster and confirmed totals required';
 END IF;
 SELECT * INTO prior FROM "StripeSandboxLedgerPosting" WHERE "requestId"=r."id" ORDER BY "ordinal" DESC LIMIT 1;
 IF NEW."previousId" IS DISTINCT FROM prior."id"
 OR NEW."deltaCapturedCents"<>NEW."capturedCents"-coalesce(prior."capturedCents",0)
 OR NEW."deltaRefundedCents"<>NEW."refundedCents"-coalesce(prior."refundedCents",0)
 OR NEW."deltaDisputedLossCents"<>NEW."disputedLossCents"-coalesce(prior."disputedLossCents",0)
 OR NEW."balanceBeforeCents"<>coalesce(prior."balanceAfterCents",NEW."originalCents") THEN
   RAISE EXCEPTION 'Non-branching exact sandbox ledger delta required';
 END IF;
 IF prior."id" IS NOT NULL AND EXISTS(
   SELECT 1 FROM "StripeSandboxSettlementProposal" previous_proposal CROSS JOIN LATERAL jsonb_array_elements(previous_proposal."effects") AS e(effect)
   WHERE previous_proposal."id"=prior."confirmationId" AND NOT p."effects" @> jsonb_build_array(e.effect)
 ) THEN RAISE EXCEPTION 'Previously posted effects cannot change'; END IF;
 RETURN NEW;
END $$;
