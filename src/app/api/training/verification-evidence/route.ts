import {trainingVerificationEvidenceJoin} from "@/lib/training/verification-evidence-sql";
import {Prisma} from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { requireAuthorization } from "@/lib/security/authorization";

export async function GET(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    requireAuthorization(context, { organizationId: context.organizationId, permission: "training.manage" });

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
