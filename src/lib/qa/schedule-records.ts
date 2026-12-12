import { db } from "../db";
import type { AuthorizationContext } from "../security/authorization";
import { authorizeQa } from "./plans";
import { expectedQaWindows, qaScheduleYear, reviewQaMeasurementWindows, type QaFrequency } from "./measurement-schedule";

export async function getQaMeasurementSchedule(context: AuthorizationContext, indicatorId: string, year?: number) {
  authorizeQa(context, "qa.read");
  const { organizationId } = context;
  const asOf = new Date().toISOString().slice(0, 10);
  return db.$transaction(async tx => {
    const [indicator] = await tx.$queryRaw<{ frequency: QaFrequency; start: string; end: string; status: string }[]>`
      SELECT i.frequency, p."periodStart"::text AS start, p."periodEnd"::text AS end, p.status
      FROM "QaIndicator" i JOIN "QaPlan" p ON p."organizationId" = i."organizationId" AND p.id = i."planId"
      WHERE i."organizationId" = ${organizationId}::uuid AND i.id = ${indicatorId}::uuid
    `;
    if (!indicator || !["APPROVED", "CLOSED"].includes(indicator.status)) return null;
    const selectedYear = year ?? qaScheduleYear(indicator, asOf);
    const windows = expectedQaWindows(indicator, indicator.frequency, selectedYear);
    if (!windows.length) return { year: selectedYear, asOf, windows: [] };
    const measurements = await tx.$queryRaw<{ start: string; end: string; classification: string }[]>`
      SELECT "periodStart"::text AS start, "periodEnd"::text AS end, classification
      FROM "QaMeasurement" WHERE "organizationId" = ${organizationId}::uuid AND "indicatorId" = ${indicatorId}::uuid
        AND "periodStart" <= ${windows.at(-1)!.end}::date AND "periodEnd" >= ${windows[0].start}::date
      ORDER BY "periodStart", id
    `;
    return { year: selectedYear, asOf, windows: reviewQaMeasurementWindows(windows, measurements, asOf, indicator.status === "CLOSED") };
  }, { isolationLevel: "RepeatableRead" });
}
