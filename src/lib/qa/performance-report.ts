import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "../db";
import { renderGovernedCsv } from "../reporting/finalized-reports";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";
import { listQaPerformance } from "./performance";
import { authorizeQa, QaAccessDenied } from "./plans";

export const qaReportPeriod = z.object({ start: z.iso.date(), end: z.iso.date() }).strict()
  .refine(period => period.start <= period.end, "Start date must precede or match end date");

function spreadsheetText(text: string) {
  return /^[=@+\-]/.test(text.trimStart()) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
}

export async function exportQaPerformance(
  context: AuthorizationContext,
  planId: string,
  period: z.infer<typeof qaReportPeriod>,
) {
  authorizeQa(context, "qa.read");
  if (!evaluateAuthorization(context, { organizationId: context.organizationId, permission: "report.export" }).allowed) {
    throw new QaAccessDenied();
  }
  const asOf = new Date().toISOString();
  return db.$transaction(async tx => {
    const [row] = await listQaPerformance(context, null, asOf.slice(0, 10), { planId, ...period }, tx);
    if (!row) return null;

    const csv = renderGovernedCsv([{
      "Program number": spreadsheetText(row.planNumber),
      "Program title": spreadsheetText(row.title),
      "Program period": row.periodType,
      "Program start": row.periodStart,
      "Program end": row.periodEnd,
      "Program status": row.status,
      "Report start": period.start,
      "Report end": period.end,
      "Generated at UTC": asOf,
      "Reporting basis": "Measurements attributed by period end. Event and CAPA status as of export.",
      "Indicators": row.indicatorCount,
      "Indicators without measurements in range": row.indicatorsWithoutMeasurements,
      "Meets target": row.meetsTarget,
      "Warning": row.warnings,
      "Outside limit": row.outsideLimit,
      "Recorded with no data": row.noData,
      "Quality Event and CAPA visibility": row.quality ? "Included" : "Restricted",
      "Open events": row.quality?.openEvents,
      "Open CAPA": row.quality?.openActions,
      "Overdue CAPA": row.quality?.overdueActions,
      "Completed CAPA": row.quality?.completedActions,
    }]);
    await tx.auditEvent.create({
      data: {
        organizationId: context.organizationId,
        actorUserId: context.userId,
        action: "QA_PERFORMANCE_EXPORTED_CSV",
        entityType: "QaPlan",
        entityId: row.id,
        metadata: {
          periodStart: period.start,
          periodEnd: period.end,
          generatedAt: asOf,
          includesQualityEvents: row.quality !== null,
          sha256: createHash("sha256").update(csv, "utf8").digest("hex"),
        },
      },
    });
    return { csv, filename: `qa-performance-${period.start}-${period.end}.csv` };
  });
}
