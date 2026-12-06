ALTER TABLE "PasswordResetToken" ADD COLUMN "scope" "AuthenticationScope" NOT NULL DEFAULT 'LABORATORY';
UPDATE "PasswordResetToken" SET "consumedAt" = CURRENT_TIMESTAMP WHERE "consumedAt" IS NULL;
