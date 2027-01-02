import {trainingVerificationEvidenceJoin} from "@/lib/training/verification-evidence-sql";
import {z} from "zod";
import {Prisma} from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { requireAuthorization } from "@/lib/security/authorization";

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    requireAuthorization(context, { organizationId: context.organizationId, permission: "training.manage" });

    const params=request.nextUrl.searchParams;
    const assignmentIds=params.getAll("assignmentId");
    if(assignmentIds.length>1||(assignmentIds.length===1&&!z.uuid().safeParse(assignmentIds[0]).success))
      return NextResponse.json({error:"Invalid assignment reference"},{status:422,headers:{"Cache-Control":"private, no-store"}});
    const assignmentId=assignmentIds[0];
    // Match the assignment and publication used by the completion service. An
    // earlier pass remains valid when the learner submits a later failed attempt.
    const attempts = await db.$queryRaw<Array<{
      assignmentId: string;
      submittedAt: Date;
      passed: boolean;
      scorePercent: number;
    }>>(Prisma.sql`
      SELECT a."id" AS "assignmentId", evidence."submittedAt", evidence."passed", evidence."scorePercent"
      FROM "TrainingAssignment" a
      ${trainingVerificationEvidenceJoin()}
      WHERE a."organizationId" = ${context.organizationId}::uuid
        AND a."status" = 'ASSIGNED'
        AND a."publishedVersionId" IS NOT NULL
        ${assignmentId?Prisma.sql`AND a.id=${assignmentId}::uuid`:Prisma.empty}
    `);
    return NextResponse.json({ data: { attempts } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    if (error instanceof Error && error.message === "Access denied") {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    return NextResponse.json({ error: "Unable to retrieve verification evidence" }, { status: 500 });
  }
}
