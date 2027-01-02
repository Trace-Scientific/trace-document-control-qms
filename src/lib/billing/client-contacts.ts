import { Prisma } from "@prisma/client";
import type { NextRequest } from "next/server";
import type { z } from "zod";
import { withClientBillingScope } from "./client-authorization";
import { billingContactsInput } from "./client-contact-input";

type ContactRecord = { contacts: unknown; version: number };
export class BillingContactConflict extends Error {}
export class BillingContactSaveUnavailable extends Error {}

export async function getBillingContacts(request: NextRequest) {
  return withClientBillingScope(request, "billing.contacts.manage", async (tx, scope) => {
    const [record] = await tx.$queryRaw<ContactRecord[]>`
      SELECT "contacts", "version"
      FROM "ClientBillingContacts" WHERE "customerAccountId" = ${scope.customerAccountId}::uuid
    `;
    return record ?? { contacts: [], version: 0 };
  });
}

export async function saveBillingContacts(request: NextRequest, input: z.infer<typeof billingContactsInput>) {
  const { contacts, expectedVersion } = billingContactsInput.parse(input);
  const next = JSON.stringify(contacts);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await withClientBillingScope(request, "billing.contacts.manage", async (tx, scope) => {
        await tx.$executeRaw`
          INSERT INTO "ClientBillingContacts" ("customerAccountId") VALUES (${scope.customerAccountId}::uuid)
          ON CONFLICT ("customerAccountId") DO NOTHING
        `;
        const [current] = await tx.$queryRaw<(ContactRecord & { matchesSubmission: boolean })[]>`
          SELECT "contacts", "version", "contacts" = ${next}::jsonb AS "matchesSubmission"
          FROM "ClientBillingContacts" WHERE "customerAccountId" = ${scope.customerAccountId}::uuid FOR UPDATE
        `;
        if (!current) throw new BillingContactConflict();
        if (current.version !== expectedVersion) {
          if (current.version === expectedVersion + 1 && current.matchesSubmission) {
            const [originalChange] = await tx.$queryRaw<{ id: string }[]>`
              SELECT "id" FROM "ClientBillingContactChange"
              WHERE "customerAccountId" = ${scope.customerAccountId}::uuid
                AND "version" = ${current.version}
                AND "actorUserId" = ${scope.userId}::uuid
                AND "nextContacts" = ${next}::jsonb
            `;
            if (originalChange) return { contacts: current.contacts, version: current.version };
          }
          throw new BillingContactConflict();
        }

        const [updated] = await tx.$queryRaw<ContactRecord[]>`
          UPDATE "ClientBillingContacts"
          SET "contacts" = ${next}::jsonb, "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
          WHERE "customerAccountId" = ${scope.customerAccountId}::uuid AND "version" = ${expectedVersion}
          RETURNING "contacts", "version"
        `;
        if (!updated) throw new BillingContactConflict();

        await tx.$executeRaw`
          INSERT INTO "ClientBillingContactChange" ("customerAccountId", "actorUserId", "version", "previousContacts", "nextContacts")
          VALUES (${scope.customerAccountId}::uuid, ${scope.userId}::uuid, ${updated.version}, ${JSON.stringify(current.contacts)}::jsonb, ${next}::jsonb)
        `;
        return updated;
      });
    } catch (error) {
      const writeConflict = error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2034" || (error.code === "P2010" && error.meta?.code === "40001"));
      if (!writeConflict) throw error;
    }
  }
  throw new BillingContactSaveUnavailable();
}

/** Existing version history is visible only to contact managers, never to billing-only readers. */
export async function getBillingContactHistory(request: NextRequest, beforeVersion?: number) {
  return withClientBillingScope(request, "billing.contacts.manage", async (tx, scope) => {
    const rows = await tx.$queryRaw<Array<{
      version:number;createdAt:Date;changedByYou:boolean;previousContacts:unknown;nextContacts:unknown;
    }>>(Prisma.sql`
      SELECT "version","createdAt","actorUserId"=${scope.userId}::uuid AS "changedByYou","previousContacts","nextContacts"
      FROM "ClientBillingContactChange" WHERE "customerAccountId"=${scope.customerAccountId}::uuid
      ${beforeVersion === undefined ? Prisma.empty : Prisma.sql`AND "version"<${beforeVersion}`}
      ORDER BY "version" DESC LIMIT 26
    `);
    const page=rows.slice(0,25).map(row=>({
      version:row.version,createdAt:row.createdAt,changedByYou:row.changedByYou,
      previousContacts:billingContactsInput.parse({contacts:row.previousContacts,expectedVersion:row.version-1}).contacts,
      nextContacts:billingContactsInput.parse({contacts:row.nextContacts,expectedVersion:row.version}).contacts,
    }));
    return {rows:page,nextBeforeVersion:rows.length>25?page[page.length-1].version:null};
  });
}
