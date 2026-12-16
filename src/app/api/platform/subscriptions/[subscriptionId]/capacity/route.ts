import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { SubscriptionConflictError, SubscriptionNotFoundError } from "@/lib/platform/subscriptions";

const allowance = z.number().int().min(0).max(2147483647).nullable();
const schema = z.object({
  includedFullUsers: allowance.optional(),
  includedSites: allowance,
  includedLimitedUsers: allowance,
  expectedLockVersion: z.number().int().nonnegative(),
  reason: z.string().trim().min(1).max(1000),
}).strict();

type CapacityRow = {
  includedFullUsers: number | null;
  effectiveFullUsers: number | null;
  includedSites: number | null;
  includedLimitedUsers: number | null;
  lockVersion: number;
  status: string;
};
type Params = { params: Promise<{ subscriptionId: string }> };
const headers = { "Cache-Control": "private, no-store" };

async function readCapacity(client: Pick<Prisma.TransactionClient, "$queryRaw">, subscriptionId: string, lock = false) {
  const [row] = await client.$queryRaw<CapacityRow[]>(Prisma.sql`
    SELECT s."contractIncludedFullUsers" AS "includedFullUsers",
      COALESCE(s."contractIncludedFullUsers", pv."includedFullUsers") AS "effectiveFullUsers",
      s."contractIncludedSites" AS "includedSites", s."contractIncludedLimitedUsers" AS "includedLimitedUsers",
      s."lockVersion", s."status"::text AS status
    FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id" = s."planVersionId"
    WHERE s."id" = ${subscriptionId}::uuid
    ${lock ? Prisma.sql`FOR UPDATE OF s` : Prisma.empty}
  `);
  if (!row) throw new SubscriptionNotFoundError();
  return row;
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const id = z.string().uuid().parse((await params).subscriptionId);
    return NextResponse.json({ data: await readCapacity(db, id) }, { headers });
  } catch (error) {
    return respondSubscriptionError(error);
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
    if (request.headers.get("origin") !== request.nextUrl.origin) {
      return NextResponse.json({ error: "Invalid origin" }, { status: 403, headers });
    }
    const id = z.string().uuid().parse((await params).subscriptionId);
    const input = schema.parse(await request.json());
    const data = await db.$transaction(async tx => {
      const old = await readCapacity(tx, id, true);
      if (old.lockVersion !== input.expectedLockVersion || !["PENDING", "ACTIVE"].includes(old.status)) {
        throw new SubscriptionConflictError();
      }
      if (input.includedFullUsers !== undefined && input.includedFullUsers !== old.includedFullUsers) {
        throw new SubscriptionConflictError(
          old.status === "ACTIVE"
            ? "Use an approved seat amendment or a replacement contract to change the full-user allowance."
            : "Replace the pending subscription with one that includes the agreed full-user allowance.",
        );
      }
      if (old.includedSites === input.includedSites && old.includedLimitedUsers === input.includedLimitedUsers) return old;
      const next = {
        ...old, includedSites: input.includedSites, includedLimitedUsers: input.includedLimitedUsers,
        lockVersion: old.lockVersion + 1,
      };
      await tx.$executeRaw`
        UPDATE "Subscription" SET "contractIncludedSites" = ${next.includedSites},
          "contractIncludedLimitedUsers" = ${next.includedLimitedUsers},
          "lockVersion" = ${next.lockVersion}, "updatedAt" = now()
        WHERE "id" = ${id}::uuid
      `;
      await tx.$executeRaw`
        INSERT INTO "SubscriptionCapacityChange" ("subscriptionId","actorIdentityId","previous","next","reason")
        VALUES (${id}::uuid,${context.platformIdentityId}::uuid,${JSON.stringify(old)}::jsonb,${JSON.stringify(next)}::jsonb,${input.reason})
      `;
      return next;
    });
    return NextResponse.json({ data }, { headers });
  } catch (error) {
    return respondSubscriptionError(error);
  }
}
