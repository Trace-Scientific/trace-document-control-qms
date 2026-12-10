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
    }>>`
      SELECT a."id" AS "assignmentId", evidence."submittedAt", evidence."passed", evidence."scorePercent"
      FROM "TrainingAssignment" a
      JOIN LATERAL (
        SELECT t."submittedAt", t."passed", t."scorePercent"::float8 AS "scorePercent"
        FROM "TrainingAssessmentAttempt" t
        WHERE t."organizationId" = a."organizationId"
          AND t."assignmentId" = a."id"
          AND t."employeeId" = a."employeeId"
          AND t."courseId" = a."courseId"
          AND t."publishedVersionId" = a."publishedVersionId"
        ORDER BY t."passed" DESC, t."submittedAt" DESC, t."id" DESC
        LIMIT 1
      ) evidence ON TRUE
      WHERE a."organizationId" = ${context.organizationId}::uuid
        AND a."status" = 'ASSIGNED'
        AND a."publishedVersionId" IS NOT NULL
    `;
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
