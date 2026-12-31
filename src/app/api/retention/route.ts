import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { PrismaRetentionStore } from "@/lib/retention/prisma-store";
import { RetentionService, RetentionValidationError } from "@/lib/retention/service";

const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const listFilters=z.object({holdStatus:z.enum(["ALL","ACTIVE","RELEASED"]).default("ALL"),page:z.coerce.number().int().min(1).max(1000000).default(1)}).strict();
const uuid = z.string().uuid();
const entityType = z.enum(["Document", "DocumentVersion", "FileObject", "QualityRecord"]);
const command = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("CREATE_POLICY"), recordType: z.string().max(80), jurisdiction: z.string().max(120).nullable().optional(), retentionDays: z.number().int() }).strict(),
  z.object({ operation: z.literal("SET_POLICY_ACTIVE"), policyId: uuid, active: z.boolean() }).strict(),
  z.object({ operation: z.literal("CREATE_HOLD"), entityType, entityId: uuid, reason: z.string().max(500) }).strict(),
  z.object({ operation: z.literal("RELEASE_HOLD"), holdId: uuid, reason: z.string().max(500) }).strict(),
]);
const service = new RetentionService(new PrismaRetentionStore());

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request), params = request.nextUrl.searchParams;
    if(new Set(params.keys()).size!==params.size)return NextResponse.json({error:"Invalid retention query"},{status:422,headers});
    if (params.has("entityType") || params.has("entityId")) {
      const parsed = z.object({ entityType, entityId: uuid }).strict().parse(Object.fromEntries(params));
      return NextResponse.json({ data: await service.dispositionStatus(context, { organizationId: context.organizationId, ...parsed }) },{headers});
    }
    return NextResponse.json({ data: await service.list(context, context.organizationId,listFilters.parse(Object.fromEntries(params))) },{headers});
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401,headers });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid retention query" }, { status: 422,headers });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403,headers });
    return NextResponse.json({ error: "Unable to load retention controls" }, { status: 500,headers });
  }
}

export async function POST(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    if(!isSameOriginBrowserMutation(request)||!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
      return NextResponse.json({error:"Invalid request origin or content type"},{status:403,headers});
    const input = command.parse(await request.json().catch(()=>null));
    if (input.operation === "CREATE_POLICY") return NextResponse.json({ data: await service.createPolicy(context, { organizationId: context.organizationId, recordType: input.recordType, jurisdiction: input.jurisdiction, retentionDays: input.retentionDays }) }, { status: 201,headers });
    if (input.operation === "SET_POLICY_ACTIVE") { await service.setPolicyActive(context, { organizationId: context.organizationId, policyId: input.policyId, active: input.active }); return NextResponse.json({ data: { updated: true,id:input.policyId } },{headers}); }
    if (input.operation === "CREATE_HOLD") return NextResponse.json({ data: await service.createHold(context, { organizationId: context.organizationId, entityType: input.entityType, entityId: input.entityId, reason: input.reason }) }, { status: 201,headers });
    await service.releaseHold(context, { organizationId: context.organizationId, holdId: input.holdId, reason: input.reason });
    return NextResponse.json({ data: { released: true,id:input.holdId } },{headers});
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401,headers });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid retention request" }, { status: 422,headers });
    if (error instanceof RetentionValidationError) return NextResponse.json({ error: error.message }, { status: 409,headers });
    if (error instanceof Error && error.message === "Access denied") return NextResponse.json({ error: "Access denied" }, { status: 403,headers });
    return NextResponse.json({ error: "Retention change could not be completed" }, { status: 500,headers });
  }
}
