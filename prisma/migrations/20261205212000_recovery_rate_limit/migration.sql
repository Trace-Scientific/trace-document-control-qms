CREATE TABLE "RecoveryRateLimit" (
  "key" TEXT PRIMARY KEY,
  "windowStart" TIMESTAMPTZ NOT NULL,
  "count" INTEGER NOT NULL CHECK ("count" > 0)
);
CREATE INDEX "RecoveryRateLimit_windowStart_idx" ON "RecoveryRateLimit" ("windowStart");
