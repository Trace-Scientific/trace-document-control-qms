import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  linkRequirementSource, listRequirementSourceLinks, readableRequirementSourceKinds,
  requirementExists, RequirementSourceError, searchRequirementSources,
} from "@/lib/audits/requirement-source-links";
import { requirementSourceKinds } from "@/lib/audits/requirement-source-types";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { evaluateAuthorization } from "@/lib/security/authorization";

const kindInput = z.enum(requirementSourceKinds);
const inputSchema = z.object({
  kind: kindInput, sourceId: z.uuid(), note: z.string().trim().min(1).max(4000),
}).strict();
type Params = { params: Promise<{ requirementId: string }> };
const DISPLAY_LIMIT = 100;

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function failure(error: unknown) {
  if (error instanceof AuthenticationRequiredError) return reply({ error: "Authentication required" }, 401);
  if (error instanceof Error && error.message === "Access denied") return reply({ error: "Access denied" }, 403);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return reply({ error: "Invalid source record request" }, 400);
  if (error instanceof RequirementSourceError) return reply({ error: error.message }, 409);
  console.error("Accreditation source record operation failed", error);
  return reply({ error: "Unable to complete the source record request" }, 500);
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const context = await authenticateRequest(request);
    const { organizationId } = context;
    if (!evaluateAuthorization(context, { organizationId, permission: "requirement_evidence.read" }).allowed) {
      return reply({ error: "Access denied" }, 403);
    }
    const requirementId = z.uuid().parse((await params).requirementId);
    if (!await requirementExists(context, requirementId)) return reply({ error: "Requirement not found" }, 404);
    const kind = request.nextUrl.searchParams.get("kind");
    if (kind !== null) {
      const query = z.string().trim().max(240).parse(request.nextUrl.searchParams.get("q") ?? "");
      return reply({ data: await searchRequirementSources(context, { requirementId, kind: kindInput.parse(kind), query }) });
    }
    const canManage = evaluateAuthorization(context, { organizationId, permission: "requirement_evidence.manage" }).allowed;
    const links = await listRequirementSourceLinks(context, { requirementId }, DISPLAY_LIMIT + 1);
    return reply({ data: {
      links: links.slice(0, DISPLAY_LIMIT), truncated: links.length > DISPLAY_LIMIT,
      allowedKinds: canManage ? readableRequirementSourceKinds(context) : [],
    } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) return reply({ error: "Invalid origin" }, 403);
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return reply({ error: "JSON required" }, 415);
    }
    const context = await authenticateRequest(request);
    if (!evaluateAuthorization(context, { organizationId: context.organizationId, permission: "requirement_evidence.read" }).allowed) {
      return reply({ error: "Access denied" }, 403);
    }
    const requirementId = z.uuid().parse((await params).requirementId);
    const result = await linkRequirementSource(context, { ...inputSchema.parse(await request.json()), requirementId });
    return reply({ data: result }, result.created ? 201 : 200);
  } catch (error) {
    return failure(error);
  }
}
