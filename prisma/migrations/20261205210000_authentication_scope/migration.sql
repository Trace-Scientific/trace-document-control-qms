CREATE TYPE "AuthenticationScope" AS ENUM ('LABORATORY', 'PLATFORM');

ALTER TABLE "Session" ADD COLUMN "scope" "AuthenticationScope" NOT NULL DEFAULT 'LABORATORY';
ALTER TABLE "PendingMfaChallenge" ADD COLUMN "scope" "AuthenticationScope" NOT NULL DEFAULT 'LABORATORY';
