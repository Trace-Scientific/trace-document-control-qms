ALTER TABLE "HelpSupportRequest" ADD COLUMN "submissionKey" UUID;

ALTER TABLE "HelpSupportRequest"
  ADD CONSTRAINT "HelpSupportRequest_submitter_submission_key"
  UNIQUE ("organizationId", "submittedByUserId", "submissionKey");
