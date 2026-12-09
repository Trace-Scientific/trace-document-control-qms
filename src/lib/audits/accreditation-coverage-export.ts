import { createHash } from "node:crypto";
import { db } from "../db";
import { renderGovernedCsv } from "../reporting/finalized-reports";
import { requireAuthorization, type AuthorizationContext } from "../security/authorization";
import type { RequirementCoverage } from "./accreditation-workspace";
import { RequirementEvidenceService } from "./requirement-evidence";

function spreadsheetText(text: string) {
  return /^[=@+\-]/.test(text.trimStart()) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
}

export function renderAccreditationCoverage(
  program: { programCode: string; name: string },
  coverage: RequirementCoverage[],
  generatedAt: string,
) {
  const common = {
    "Program code": spreadsheetText(program.programCode),
    "Program name": spreadsheetText(program.name),
    "Generated at UTC": generatedAt,
  };
  return renderGovernedCsv(coverage.length ? coverage.map(row => ({
    ...common,
    "Requirement code": spreadsheetText(row.requirementCode),
    "Requirement title": spreadsheetText(row.title),
    "Mapped evidence": row.evidenceCount,
    "Current available evidence": row.currentEvidenceCount,
    "Latest internal assessment": row.latestOutcome ?? "NOT_ASSESSED",
  })) : [{
    ...common, "Requirement code": "", "Requirement title": "No requirements recorded",
    "Mapped evidence": 0, "Current available evidence": 0, "Latest internal assessment": "",
  }]);
}

export async function exportAccreditationCoverage(context: AuthorizationContext, programId: string) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "requirement_evidence.read" });
  requireAuthorization(context, { organizationId, permission: "report.export" });
  return db.$transaction(async tx => {
    const [program] = await tx.$queryRaw<{ programCode: string; name: string; generatedAt: Date }[]>`
      SELECT "programCode", name, CURRENT_TIMESTAMP AS "generatedAt" FROM "AccreditationProgram"
      WHERE "organizationId" = ${organizationId}::uuid AND id = ${programId}::uuid
    `;
    if (!program) return null;
    const coverage = await new RequirementEvidenceService().listCoverage(context, { organizationId, accreditationProgramId: programId }, tx);
    const generatedAt = program.generatedAt.toISOString();
    const csv = renderAccreditationCoverage(program, coverage, generatedAt);
    await tx.auditEvent.create({ data: {
      organizationId, actorUserId: context.userId, entityType: "AccreditationProgram", entityId: programId,
      action: "ACCREDITATION_COVERAGE_EXPORTED", metadata: {
        generatedAt, requirementCount: coverage.length, sha256: createHash("sha256").update(csv, "utf8").digest("hex"),
      },
    } });
    return { csv, filename: `accreditation-coverage-${programId}.csv` };
  }, { isolationLevel: "RepeatableRead" });
}
