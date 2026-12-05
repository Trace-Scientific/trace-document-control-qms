import { createHmac } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";

export async function allowRecoveryRequest(input: {
  operation: "request" | "complete";
  trustedClientKey: string;
  secret: string;
}): Promise<boolean> {
  if (input.secret.length < 32 || !input.trustedClientKey || input.trustedClientKey.length > 512) return false;
  const digest = (value: string) => createHmac("sha256", input.secret).update(value).digest("hex");
  const limits = [
    { key: digest(input.operation + ":global"), limit: 300 },
    { key: digest(input.operation + ":client:" + input.trustedClientKey), limit: input.operation === "request" ? 5 : 10 },
  ];
  try {
    return await db.$transaction(async tx => {
      for (const item of limits) {
        const rows = await tx.$queryRaw<Array<{ count: number }>>(Prisma.sql`
          INSERT INTO "RecoveryRateLimit" ("key", "windowStart", "count")
          VALUES (${item.key}, date_trunc('hour', CURRENT_TIMESTAMP), 1)
          ON CONFLICT ("key") DO UPDATE SET
            "count" = CASE WHEN "RecoveryRateLimit"."windowStart" < EXCLUDED."windowStart"
              THEN 1 ELSE LEAST("RecoveryRateLimit"."count" + 1, 1000000) END,
            "windowStart" = EXCLUDED."windowStart"
          RETURNING "count"
        `);
        if (rows.length !== 1 || rows[0].count > item.limit) return false;
      }
      return true;
    });
  } catch {
    return false;
  }
}
