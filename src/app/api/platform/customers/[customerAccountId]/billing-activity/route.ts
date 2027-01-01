import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { historyExportLimit, historyPageSize, readBillingSettlementHistory, summarizeBillingSettlementHistory } from "@/lib/billing/client-history";
import { financialDownload } from "@/lib/billing/financial-download";
import { billingSettlementCsvRows, billingSettlementTotalsCsvRows } from "@/lib/billing/settlement-history-csv";
import { utcDate } from "@/lib/billing/utc-date-filter";
import { db } from "@/lib/db";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { CustomerAccountNotFoundError } from "@/lib/platform/customer-accounts";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";

const headers = { "Cache-Control": "private, no-store" };
const activityInput = z.object({
  kind: z.enum(["PAYMENTS", "CREDITS"]),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  status: z.enum(["RECORDED", "REVERSED"]).optional(),
  reference: z.string().trim().min(1).max(200).optional(),
  number: z.string().regex(/^[0-9]{1,19}$/).optional(),
  start: utcDate.optional(),
  end: utcDate.optional(),
  page: z.coerce.number().int().min(1).max(10000).optional(),
  format: z.enum(["csv", "totals-csv"]).optional(),
}).strict()
  .refine(({ start, end }) => !start || !end || start <= end)
  .refine(({ page, format }) => !format || page === undefined);

export async function GET(request: NextRequest, { params }: { params: Promise<{ customerAccountId: string }> }) {
  try {
    const actor = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(actor, { permission: "platform.subscription.read" });
    const accountId = z.string().uuid().parse((await params).customerAccountId);
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some(key=>query.getAll(key).length!==1)) return NextResponse.json({error:"Duplicate activity filter"},{status:422,headers});
    const { format, page, reference, ...filters } = activityInput.parse(Object.fromEntries(query));
    return await db.$transaction(async tx => {
      const [account] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "CustomerAccount" WHERE "id" = ${accountId}::uuid
      `;
      if (!account) throw new CustomerAccountNotFoundError();

      if (!format) {
        const data = await readBillingSettlementHistory(tx, accountId, { ...filters, page: page ?? 1 }, "page", { reference });
        const currencies = await tx.$queryRaw<{ currency: string }[]>`
          SELECT DISTINCT "currency" FROM "CommercialInvoice"
          WHERE "customerAccountId" = ${accountId}::uuid AND "issuedAt" IS NOT NULL AND "status" IN ('ISSUED', 'VOIDED')
          ORDER BY "currency"
        `;
        const totals = await summarizeBillingSettlementHistory(tx, accountId, filters, reference);
        return NextResponse.json({ customerAccountId:account.id, filters:{kind:filters.kind,currency:filters.currency??null,status:filters.status??null,number:filters.number??null,start:filters.start??null,end:filters.end??null,reference:reference??null},
          data:{...data,pageSize:historyPageSize,matchingRows:totals.reduce((n,row)=>n+BigInt(row.transactionCount),0n).toString()}, totals, currencies: currencies.map(row => row.currency) }, { headers });
      }
      const totalsOnly = format === "totals-csv";
      let rows: ReturnType<typeof billingSettlementCsvRows>;
      if (totalsOnly) {
        const totals = await summarizeBillingSettlementHistory(tx, accountId, filters, reference);
        rows = billingSettlementTotalsCsvRows(totals);
      } else {
        const data = await readBillingSettlementHistory(tx, accountId, { ...filters, page: 1 }, "export", { reference });
        if (data.hasMore) return NextResponse.json({
          error: `More than ${historyExportLimit.toLocaleString("en-US")} records match. Narrow the filters and try again.`,
        }, { status: 422, headers });
        rows = billingSettlementCsvRows(data.kind, data.rows, { includeReference: true });
      }
      const filename = `trace-qms-customer-${filters.kind.toLowerCase()}${totalsOnly ? "-totals" : ""}.csv`;
      const response = financialDownload(filename, rows);
      const sha256 = createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      await writePlatformAudit(tx, actor, "billing.activity.exported", "CustomerAccount", accountId,
        totalsOnly ? "Download customer payment or credit totals" : "Download customer payment or credit history", {
          filters, ...(reference ? { referenceSearched: true } : {}), rowCount: rows.length - 1, format, sha256,
        });
      return response;
    }, { isolationLevel: "RepeatableRead" });
  } catch (error) {
    const response = respondSubscriptionError(error);
    response.headers.set("Cache-Control", headers["Cache-Control"]);
    return response;
  }
}
