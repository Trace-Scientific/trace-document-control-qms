import { z } from "zod";
import { db } from "../db";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { SubscriptionConflictError, SubscriptionNotFoundError } from "./subscriptions";
import { discoverQuickBooksTaxCodes } from "./quickbooks-tax-code-discovery";

export const taxRevisionInput = z.object({
  connectionId: z.string().uuid(),
  expectedRevision: z.number().int().min(0).max(2147483646).nullable(),
  expectedTaxCodeId: z.string().regex(/^[0-9]{1,200}$/).nullable(),
  treatment: z.enum(["NON_TAXABLE_CONFIRMED", "TAX_REVIEW_REQUIRED"]),
  code: z.object({ id: z.string().regex(/^[0-9]{1,200}$/), name: z.string().min(1).max(500).refine(value => value.trim().length > 0) }).strict().nullable(),
  reason: z.string().trim().min(1).max(1000),
  confirmed: z.literal(true),
}).strict().superRefine((v, ctx) => {
  if ((v.treatment === "NON_TAXABLE_CONFIRMED") !== (v.code !== null)) {
    ctx.addIssue({ code: "custom", path: ["code"], message: "Confirmed non-taxable treatment requires a verified code; review required must clear the code." });
  }
  if (v.expectedRevision === null && v.expectedTaxCodeId !== null) {
    ctx.addIssue({ code: "custom", path: ["expectedTaxCodeId"], message: "Initial decision cannot have an expected code." });
  }
});
type History = {
  revision: number; treatment: string; externalTaxCodeId: string | null; externalTaxCodeName: string | null;
  reason: string; mappingReason: string | null; createdAt: Date; mappedAt: Date | null; createdByIdentityId: string;
};
export async function readQuickBooksTaxRevisions(context: PlatformAuthorizationContext, connectionId: string) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
  z.string().uuid().parse(connectionId);
  return loadTaxRevisions(connectionId);
}
async function loadTaxRevisions(connectionId: string) {
  // One statement gives a consistent current configuration, history and permanent lock.
  const [row] = await db.$queryRaw<{ locked: boolean; authorized: boolean; history: History[] }[]>`
    SELECT COALESCE(f."locked",false) AS "locked", COALESCE(c."refreshExpiresAt">clock_timestamp(),false) AS "authorized",
      COALESCE((SELECT jsonb_agg(to_jsonb(h)-'connectionId' ORDER BY h."revision" DESC)
        FROM "CommercialAccountingTaxConfigurationHistory" h WHERE h."connectionId"=a."id"),'[]'::jsonb) AS "history"
    FROM "CommercialAccountingConnection" a
    LEFT JOIN "CommercialAccountingTaxRevisionFence" f ON f."connectionId"=a."id"
    LEFT JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
    WHERE a."id"=${connectionId}::uuid AND a."provider"='QUICKBOOKS_ONLINE' AND a."environment"='SANDBOX'
  `;
  if (!row) throw new SubscriptionNotFoundError();
  return { ...row, canChange: !row.locked && row.authorized && process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED === "true" };
}
export async function recordQuickBooksTaxRevision(context: PlatformAuthorizationContext, input: unknown) {
  requirePlatformAuthorization(context, { permission: "platform.subscription.manage" });
  if (process.env.QBO_SANDBOX_AUTHORIZATION_ENABLED !== "true") throw new SubscriptionConflictError("Sandbox configuration disabled");
  const v = taxRevisionInput.parse(input);
  // Fail before any provider read when the selected configuration is stale or locked.
  const prior = await loadTaxRevisions(v.connectionId);
  const previous = prior.history[0];
  if (!prior.canChange || (previous?.revision ?? null) !== v.expectedRevision ||
      (previous?.externalTaxCodeId ?? null) !== v.expectedTaxCodeId) {
    throw new SubscriptionConflictError("Tax configuration locked or changed; refresh before continuing");
  }
  const code = v.code;
  if (code) {
    const codes = await discoverQuickBooksTaxCodes(context, v.connectionId);
    if (!codes.data.some(c => c.id === code.id && c.name === code.name && c.taxable === false && c.nonTaxableCandidate)) {
      throw new SubscriptionConflictError("Non-taxable sandbox code unavailable or changed; rediscover codes");
    }
  }
  return db.$transaction(async tx => {
    const [credential] = await tx.$queryRaw<{ id: string }[]>`
      SELECT a."id" FROM "CommercialAccountingConnection" a JOIN "CommercialAccountingCredential" c ON c."connectionId"=a."id"
      WHERE a."id"=${v.connectionId}::uuid AND a."environment"='SANDBOX' AND a."provider"='QUICKBOOKS_ONLINE'
      AND c."refreshExpiresAt">clock_timestamp() FOR UPDATE OF c
    `;
    if (!credential) throw new SubscriptionConflictError("Authorized sandbox connection required");
    // Reserve the same durable row as invoice evidence. This is an actual write,
    // not just a read/lock, so stale-snapshot transactions also fail safely.
    const reserved = await tx.$executeRaw`
      INSERT INTO "CommercialAccountingTaxRevisionFence" ("connectionId","locked") VALUES (${v.connectionId}::uuid,false)
      ON CONFLICT ("connectionId") DO UPDATE SET "locked"=false WHERE NOT "CommercialAccountingTaxRevisionFence"."locked"
    `;
    if (reserved !== 1) throw new SubscriptionConflictError("Invoice evidence permanently locks tax configuration");
    const [current] = await tx.$queryRaw<History[]>`
      SELECT * FROM "CommercialAccountingEffectiveTaxConfiguration" WHERE "connectionId"=${v.connectionId}::uuid
    `;
    if ((current?.revision ?? null) !== v.expectedRevision || (current?.externalTaxCodeId ?? null) !== v.expectedTaxCodeId) {
      throw new SubscriptionConflictError("Tax configuration changed; refresh before continuing");
    }
    if (current && current.treatment === v.treatment && current.externalTaxCodeId === (code?.id ?? null) &&
        current.externalTaxCodeName === (code?.name ?? null)) {
      throw new SubscriptionConflictError("Tax configuration has not changed");
    }
    const revision = current ? current.revision + 1 : 0;
    if (!current) {
      await tx.$executeRaw`
        INSERT INTO "CommercialAccountingInvoiceTaxConfiguration" ("connectionId","treatment","reason","createdByIdentityId")
        VALUES (${v.connectionId}::uuid,${v.treatment},${v.reason},${context.platformIdentityId}::uuid)
      `;
      if (code) await tx.$executeRaw`
        INSERT INTO "CommercialAccountingTaxCodeMap" ("connectionId","externalTaxCodeId","externalTaxCodeName","reason","createdByIdentityId")
        VALUES (${v.connectionId}::uuid,${code.id},${code.name},${v.reason},${context.platformIdentityId}::uuid)
      `;
    } else {
      await tx.$executeRaw`
        INSERT INTO "CommercialAccountingTaxConfigurationRevision" ("connectionId","revision","previousTaxCodeId","treatment","externalTaxCodeId","externalTaxCodeName","reason","createdByIdentityId")
        VALUES (${v.connectionId}::uuid,${revision},${v.expectedTaxCodeId},${v.treatment},${code?.id ?? null},${code?.name ?? null},${v.reason},${context.platformIdentityId}::uuid)
      `;
    }
    await tx.$executeRaw`
      INSERT INTO "PlatformAuditEvent" ("id","actorIdentityId","actorMembershipId","action","entityType","entityId","reason","metadata")
      VALUES (gen_random_uuid(),${context.platformIdentityId}::uuid,${context.platformMembershipId}::uuid,
        ${current ? "accounting.tax.configuration.revised" : "accounting.tax.configuration.recorded"},
        'CommercialAccountingConnection',${v.connectionId}::uuid,${v.reason},
        ${JSON.stringify({ environment: "SANDBOX", revision, previous: current ? { revision: current.revision, treatment: current.treatment, codeId: current.externalTaxCodeId, codeName: current.externalTaxCodeName } : null, treatment: v.treatment, codeId: code?.id ?? null, codeName: code?.name ?? null })}::jsonb)
    `;
    return { id: v.connectionId, revision };
  });
}
