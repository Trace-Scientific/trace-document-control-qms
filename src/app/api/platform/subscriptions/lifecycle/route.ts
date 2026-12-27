import { createHash, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { financialDownload } from "@/lib/billing/financial-download";
import { authenticatePlatformRequest } from "@/lib/platform/authenticated-request";
import { requirePlatformAuthorization } from "@/lib/platform/authorization";
import { lifecycleInput, readCommercialLifecycle, lifecycleCsvRows, LifecyclePortfolioTooLarge, LifecycleCustomerNotFound } from "@/lib/platform/commercial-lifecycle";
import { respondSubscriptionError } from "@/lib/platform/subscription-api";
import { writePlatformAudit } from "@/lib/platform/subscriptions";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: NextRequest) {
  try {
    const context = await authenticatePlatformRequest(request);
    requirePlatformAuthorization(context, { permission: "platform.subscription.read" });
    const params = request.nextUrl.searchParams;
    const input = lifecycleInput.safeParse(Object.fromEntries(params));
    if (!input.success || [...params.keys()].some(key=>params.getAll(key).length!==1) ||
        (input.data.format && params.has("page"))) return NextResponse.json({error:"Invalid lifecycle query"},{status:400,headers});
    return await db.$transaction(async tx=>{
      const data = await readCommercialLifecycle(tx,input.data);
      if (!input.data.format) return NextResponse.json({data},{headers});
      const response = financialDownload("trace-qms-commercial-lifecycle.csv",lifecycleCsvRows(data));
      const sha256 = createHash("sha256").update(new Uint8Array(await response.clone().arrayBuffer())).digest("hex");
      const id = input.data.customerAccountId;
      await writePlatformAudit(tx,context,"billing.lifecycle.exported",id?"CustomerAccount":"CommercialLifecycleExport",id??randomUUID(),
        "Download commercial lifecycle follow-up", {asOf:data.asOf,view:data.view,horizon:data.horizon,rowCount:data.total,sha256});
      return response;
    },{isolationLevel:"RepeatableRead",timeout:15000});
  } catch (error) {
    if (error instanceof LifecyclePortfolioTooLarge) return NextResponse.json({error:"Portfolio exceeds 10,000 accounts; open one customer."},{status:422,headers});
    if (error instanceof LifecycleCustomerNotFound) return NextResponse.json({error:"Customer account not found"},{status:404,headers});
    const response=respondSubscriptionError(error); response.headers.set("Cache-Control",headers["Cache-Control"]); return response;
  }
}
