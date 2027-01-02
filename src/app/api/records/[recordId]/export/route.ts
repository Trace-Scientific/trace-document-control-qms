import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { exportQualityRecord, RecordExportIntegrityError, RecordExportValidationError } from "@/lib/records/export";

const requestSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
const privateHeaders={"cache-control":"private, no-store","x-content-type-options":"nosniff",Vary:"Cookie"};

export async function POST(request: NextRequest, { params }: { params: Promise<{ recordId: string }> }) {
  try {
    const context = await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request)||!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return NextResponse.json({error:"Invalid request origin"},{status:403,headers:privateHeaders});
    if(request.nextUrl.searchParams.size)return NextResponse.json({error:"Unexpected query filter"},{status:422,headers:privateHeaders});
    const recordId = z.string().uuid().parse((await params).recordId).toLowerCase();
    const input = requestSchema.parse(await request.json().catch(()=>null));
    const exported = await exportQualityRecord(context, { organizationId: context.organizationId, recordId, reason: input.reason });
    const safeName = exported.filename.replace(/[^a-zA-Z0-9._ ()-]/g, "_").trim()||"quality-record-export";
    return new NextResponse(Buffer.from(exported.bytes), {
      headers: {
        "content-type": exported.mimeType,
        "content-disposition": `attachment; filename="${safeName}"`,
        ...privateHeaders,
        "x-quality-record-id": exported.recordId,
        "x-quality-record-number": /^[\x20-\x7e]+$/.test(exported.recordNumber)?exported.recordNumber:encodeURIComponent(exported.recordNumber),
        "x-quality-record-status": exported.status,
        "x-quality-record-type": /^[\x20-\x7e]+$/.test(exported.recordTypeCode)?exported.recordTypeCode:encodeURIComponent(exported.recordTypeCode),
        "x-content-sha256": exported.sha256,
      },
    });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401,headers:privateHeaders });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid regulated record export request" }, { status: 422,headers:privateHeaders });
    if (error instanceof RecordExportValidationError || error instanceof RecordExportIntegrityError) return NextResponse.json({ error: error.message }, { status: 409,headers:privateHeaders });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403,headers:privateHeaders });
    return NextResponse.json({ error: "Regulated record could not be exported" }, { status: 500,headers:privateHeaders });
  }
}
