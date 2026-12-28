-- An ambiguous command response is not evidence that a transaction did or did
-- not commit. Inspect the exact synthetic command under the same ledger lock.
-- This independent rail records observations only; it cannot post or retry.
CREATE TABLE "CommercialSyntheticAdjustmentRecoveryObservation" (
 "id" uuid PRIMARY KEY,
 "fixtureId" uuid NOT NULL REFERENCES "CommercialSyntheticAdjustmentFixture"("id") ON DELETE RESTRICT,
 "requestedExecutionId" uuid NOT NULL,
 "requestedProposalId" uuid NOT NULL,
 "requestedDecisionId" uuid NOT NULL,
 "requestedRevision" text NOT NULL CHECK ("requestedRevision"~'^[a-f0-9]{64}$'),
 "requestedExecutorIdentityId" uuid NOT NULL,
 "requestedExecutorMembershipId" uuid NOT NULL,
 "ledgerRevision" text NOT NULL CHECK ("ledgerRevision"~'^[a-f0-9]{64}$'),
 "balanceCents" integer NOT NULL CHECK ("balanceCents" BETWEEN 0 AND 1200),
 "disposition" text NOT NULL CHECK ("disposition" IN ('COMMITTED_VERIFIED','COMMITTED_VERIFY_REQUIRED','NOT_RECORDED_IDENTICAL_RETRY_ONLY',
   'HELD_LEDGER','HELD_CONFLICT','HELD_STALE_APPROVAL','HELD_AUTHORIZATION')),
 "verificationId" uuid REFERENCES "CommercialSyntheticAdjustmentVerification"("id") ON DELETE RESTRICT,
 "reason" text NOT NULL CHECK (length(btrim("reason")) BETWEEN 1 AND 1000),
 "actorIdentityId" uuid NOT NULL REFERENCES "PlatformIdentity"("id") ON DELETE RESTRICT,
 "actorMembershipId" uuid NOT NULL REFERENCES "PlatformMembership"("id") ON DELETE RESTRICT,
 "recordedAt" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (("disposition"='COMMITTED_VERIFIED')=("verificationId" IS NOT NULL))
);
CREATE INDEX synthetic_adjustment_recovery_history ON "CommercialSyntheticAdjustmentRecoveryObservation" ("fixtureId","recordedAt" DESC,"id");

CREATE FUNCTION synthetic_adjustment_recovery_snapshot(fixture uuid,account uuid,invoice uuid,requested_execution uuid,
 requested_proposal uuid,requested_decision uuid,requested_revision text,requested_identity uuid,requested_membership uuid)
RETURNS TABLE("ledgerRevision" text,"balanceCents" integer,"disposition" text,"verificationId" uuid)
LANGUAGE plpgsql AS $$
DECLARE f "CommercialSyntheticAdjustmentFixture"%ROWTYPE; p "CommercialSyntheticAdjustmentProposal"%ROWTYPE;
 d "CommercialSyntheticAdjustmentDecision"%ROWTYPE; x "CommercialSyntheticAdjustmentExecution"%ROWTYPE;
 v "CommercialSyntheticAdjustmentVerification"%ROWTYPE; snap record; result_state text; verified_id uuid;
BEGIN
 SELECT * INTO snap FROM synthetic_adjustment_snapshot(fixture,account,invoice);
 IF NOT FOUND THEN RETURN; END IF;
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=fixture;
 SELECT * INTO x FROM "CommercialSyntheticAdjustmentExecution" WHERE "fixtureId"=fixture;
 IF x."id" IS NOT NULL THEN
   IF ROW(x."id",x."proposalId",x."decisionId",x."revision",x."actorIdentityId",x."actorMembershipId")
      IS DISTINCT FROM ROW(requested_execution,requested_proposal,requested_decision,requested_revision,requested_identity,requested_membership)
   THEN result_state:='HELD_CONFLICT';
   ELSIF snap."state"<>'EXECUTED' OR snap."executionId"<>x."id" OR snap."balanceCents"<>x."afterCents" THEN result_state:='HELD_LEDGER';
   ELSE
     SELECT * INTO v FROM "CommercialSyntheticAdjustmentVerification" WHERE "executionId"=x."id";
     IF v."revision"=snap."revision" AND v."balanceCents"=snap."balanceCents" THEN
       result_state:='COMMITTED_VERIFIED'; verified_id:=v."id";
     ELSE result_state:='COMMITTED_VERIFY_REQUIRED'; END IF;
   END IF;
 ELSIF snap."state"<>'READY' THEN result_state:='HELD_LEDGER';
 ELSIF EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentExecution" WHERE "id"=requested_execution) THEN result_state:='HELD_CONFLICT';
 ELSE
   SELECT * INTO p FROM "CommercialSyntheticAdjustmentProposal" WHERE "fixtureId"=fixture ORDER BY "sequence" DESC LIMIT 1;
   SELECT * INTO d FROM "CommercialSyntheticAdjustmentDecision" WHERE "proposalId"=p."id";
   IF p."id" IS DISTINCT FROM requested_proposal OR d."id" IS DISTINCT FROM requested_decision OR d."decision" IS DISTINCT FROM 'APPROVE'
     OR p."revision" IS DISTINCT FROM requested_revision OR d."revision" IS DISTINCT FROM requested_revision OR snap."revision" IS DISTINCT FROM requested_revision
     OR EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentRevocation" WHERE "decisionId"=d."id")
   THEN result_state:='HELD_STALE_APPROVAL';
   ELSIF requested_identity IN (f."actorIdentityId",p."actorIdentityId",d."actorIdentityId")
     OR NOT commercial_rehearsal_actor(account,requested_identity,requested_membership,'platform.billing.adjustment.rehearse.execute')
     OR NOT commercial_rehearsal_actor(account,p."actorIdentityId",p."actorMembershipId",'platform.billing.adjustment.rehearse.prepare')
     OR NOT commercial_rehearsal_actor(account,d."actorIdentityId",d."actorMembershipId",'platform.billing.adjustment.rehearse.review')
   THEN result_state:='HELD_AUTHORIZATION';
   ELSE result_state:='NOT_RECORDED_IDENTICAL_RETRY_ONLY'; END IF;
 END IF;
 RETURN QUERY SELECT snap."revision",snap."balanceCents"::integer,result_state,verified_id;
END $$;

CREATE FUNCTION guard_synthetic_adjustment_recovery_observation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE f "CommercialSyntheticAdjustmentFixture"%ROWTYPE; snap record;
BEGIN
 SELECT * INTO f FROM "CommercialSyntheticAdjustmentFixture" WHERE "id"=NEW."fixtureId";
 IF NOT synthetic_adjustment_scope(f."customerAccountId",f."invoiceId")
   OR NOT commercial_rehearsal_actor(f."customerAccountId",NEW."actorIdentityId",NEW."actorMembershipId",'platform.billing.adjustment.rehearse.report')
   OR NEW."actorIdentityId" IN (f."actorIdentityId",NEW."requestedExecutorIdentityId")
   OR EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentProposal" p WHERE p."fixtureId"=f."id" AND p."actorIdentityId"=NEW."actorIdentityId")
   OR EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentDecision" d JOIN "CommercialSyntheticAdjustmentProposal" p ON p."id"=d."proposalId"
     WHERE p."fixtureId"=f."id" AND d."actorIdentityId"=NEW."actorIdentityId")
   OR EXISTS(SELECT 1 FROM "CommercialSyntheticAdjustmentExecution" x WHERE x."fixtureId"=f."id" AND x."actorIdentityId"=NEW."actorIdentityId")
 THEN RAISE EXCEPTION 'Independent isolated recovery observer required'; END IF;
 SELECT * INTO snap FROM synthetic_adjustment_recovery_snapshot(f."id",f."customerAccountId",f."invoiceId",NEW."requestedExecutionId",
   NEW."requestedProposalId",NEW."requestedDecisionId",NEW."requestedRevision",NEW."requestedExecutorIdentityId",NEW."requestedExecutorMembershipId");
 IF NOT FOUND OR ROW(NEW."ledgerRevision",NEW."balanceCents",NEW."disposition",NEW."verificationId")
   IS DISTINCT FROM ROW(snap."ledgerRevision",snap."balanceCents",snap."disposition",snap."verificationId")
 THEN RAISE EXCEPTION 'Exact current synthetic recovery evidence required'; END IF;
 NEW."recordedAt":=CURRENT_TIMESTAMP; RETURN NEW;
END $$;
CREATE FUNCTION require_synthetic_adjustment_recovery_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (SELECT count(*) FROM "PlatformAuditEvent" a WHERE a."entityType"='CommercialSyntheticAdjustmentRecoveryObservation' AND a."entityId"=NEW."id"
   AND a."action"='accounting.synthetic-adjustment.recovery.observed' AND a."actorIdentityId"=NEW."actorIdentityId"
   AND a."actorMembershipId"=NEW."actorMembershipId" AND a."reason"=NEW."reason"
   AND a."metadata" @> jsonb_build_object('fixtureId',NEW."fixtureId",'requestedExecutionId',NEW."requestedExecutionId",
     'requestedProposalId',NEW."requestedProposalId",'requestedDecisionId',NEW."requestedDecisionId",'requestedRevision',NEW."requestedRevision",
     'requestedExecutorIdentityId',NEW."requestedExecutorIdentityId",'requestedExecutorMembershipId',NEW."requestedExecutorMembershipId",
     'ledgerRevision',NEW."ledgerRevision",'balanceCents',NEW."balanceCents",'disposition',NEW."disposition",'verificationId',NEW."verificationId",
     'syntheticOnly',true,'livePaymentsEnabled',false,'providerRequestsMade',false,'ledgerMutation',false,'automaticRetry',false))<>1
 THEN RAISE EXCEPTION 'Atomic attributable synthetic recovery audit required'; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER synthetic_adjustment_recovery_guard BEFORE INSERT ON "CommercialSyntheticAdjustmentRecoveryObservation" FOR EACH ROW EXECUTE FUNCTION guard_synthetic_adjustment_recovery_observation();
CREATE CONSTRAINT TRIGGER synthetic_adjustment_recovery_audit AFTER INSERT ON "CommercialSyntheticAdjustmentRecoveryObservation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_synthetic_adjustment_recovery_audit();
CREATE TRIGGER synthetic_adjustment_recovery_immutable BEFORE UPDATE OR DELETE ON "CommercialSyntheticAdjustmentRecoveryObservation" FOR EACH ROW EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
CREATE TRIGGER synthetic_adjustment_recovery_no_truncate BEFORE TRUNCATE ON "CommercialSyntheticAdjustmentRecoveryObservation" FOR EACH STATEMENT EXECUTE FUNCTION reject_hosted_sandbox_history_mutation();
