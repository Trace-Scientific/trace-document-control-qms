import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { billingContactInput } from "@/lib/billing/client-contact-input";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { respondCustomerAccountError } from "@/lib/platform/customer-account-api";
import { CustomerAccountNotFoundError } from "@/lib/platform/customer-accounts";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ customerAccountId: string }> },
) {
  const cacheControl = "private, no-store";
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const id = z.string().uuid().parse((await params).customerAccountId);
    const [row] = await db.$queryRaw<{ contacts: unknown; updatedAt: Date | null }[]>`
      SELECT contacts."contacts", contacts."updatedAt"
      FROM "CustomerAccount" AS account
      LEFT JOIN "ClientBillingContacts" AS contacts ON contacts."customerAccountId" = account."id"
      WHERE account."id" = ${id}::uuid
    `;
    if (!row) throw new CustomerAccountNotFoundError();

    const contacts = z.array(billingContactInput).safeParse(row.contacts ?? []);
    if (!contacts.success) throw new Error("Invalid stored billing contacts");

    return NextResponse.json(
      { data: { contacts: contacts.data, updatedAt: row.updatedAt } },
      { headers: { "Cache-Control": cacheControl } },
    );
  } catch (error) {
    const response = respondCustomerAccountError(error);
    response.headers.set("Cache-Control", cacheControl);
    return response;
  }
}
