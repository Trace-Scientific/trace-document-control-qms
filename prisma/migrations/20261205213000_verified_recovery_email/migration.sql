ALTER TABLE "User"
  ADD COLUMN "recoveryVerifiedEmail" TEXT,
  ADD COLUMN "recoveryEmailVerifiedAt" TIMESTAMPTZ(3);
