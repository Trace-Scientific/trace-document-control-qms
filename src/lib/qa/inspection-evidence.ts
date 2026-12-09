import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { evaluateAuthorization, type AuthorizationContext } from "../security/authorization";
import { measurementFollowUpColumn, measurementFollowUpJoins, type MeasurementFollowUp } from "./measurement-follow-up";
import { authorizeQa, QaAccessDenied } from "./plans";

function escapeHtml(value: unknown) {
  return String(value ?? "—").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function table(title: string, headers: string[], rows: unknown[][]) {
  return `<section><h2>${escapeHtml(title)}</h2>${rows.length === 0 ? "<p>No records.</p>" : `
    <table><thead><tr>${headers.map(header => `<th scope="col">${escapeHtml(header)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(value => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`).join("")}</tbody></table>`}</section>`;
}

type Plan = {
  id: string; planNumber: string; title: string; status: string; periodType: string;
  periodStart: string; periodEnd: string; annualPlanId: string | null; lockVersion: number; owner: string;
};
type Objective = { title: string; description: string; phase: string; owner: string; reviewDueOn: string };
type Indicator = {
  id: string; indicatorNumber: string; title: string; description: string; phase: string; owner: string;
  frequency: string; measurementType: string; numeratorDefinition: string; denominatorDefinition: string | null;
  direction: string; target: string; warningThreshold: string;
};
type Measurement = {
  id: string; indicatorNumber: string; periodStart: string; periodEnd: string; numerator: string;
  denominator: string | null; value: string | null; classification: string; sourceNote: string;
  recordedAt: Date; recordedBy: string; qualityEvent: MeasurementFollowUp | null;
};
type Review = { reviewNumber: string; title: string; status: string; recordedAt: Date; summary: string };

export async function exportQaInspectionEvidence(context: AuthorizationContext, planId: string) {
  const { organizationId } = context;
  const allowed = (permission: string) => evaluateAuthorization(context, { organizationId, permission }).allowed;
  authorizeQa(context, "qa.read");
  if (!allowed("report.export")) throw new QaAccessDenied();
  const includeQuality = allowed("quality_event.read");
  const includeReviews = allowed("management_review.read");
  const generatedAt = new Date().toISOString();

  return db.$transaction(async tx => {
    const [plan] = await tx.$queryRaw<Plan[]>`
      SELECT p.id, p."planNumber", p.title, p.status, p."periodType", p."periodStart"::text, p."periodEnd"::text,
        p."annualPlanId", p."lockVersion", concat_ws(' ', u."firstName", u."lastName") AS owner
      FROM "QaPlan" p JOIN "User" u ON u."organizationId" = p."organizationId" AND u.id = p."ownerUserId"
      WHERE p."organizationId" = ${organizationId}::uuid AND p.id = ${planId}::uuid
        AND p.status IN ('APPROVED', 'CLOSED')
    `;
    if (!plan) return null;

    const objectives = await tx.$queryRaw<Objective[]>`
      SELECT o.title, o.description, o.phase, o."reviewDueOn"::text, concat_ws(' ', u."firstName", u."lastName") AS owner
      FROM "QaObjective" o JOIN "User" u ON u."organizationId" = o."organizationId" AND u.id = o."ownerUserId"
      WHERE o."organizationId" = ${organizationId}::uuid AND o."planId" = ${planId}::uuid
      ORDER BY o."reviewDueOn", o.id
    `;
    const indicators = await tx.$queryRaw<Indicator[]>`
      SELECT i.id, i."indicatorNumber", i.title, i.description, i.phase, i.frequency, i."measurementType",
        i."numeratorDefinition", i."denominatorDefinition", i.direction, i.target::text, i."warningThreshold"::text,
        concat_ws(' ', u."firstName", u."lastName") AS owner
      FROM "QaIndicator" i JOIN "User" u ON u."organizationId" = i."organizationId" AND u.id = i."ownerUserId"
      WHERE i."organizationId" = ${organizationId}::uuid AND i."planId" = ${planId}::uuid
      ORDER BY i."indicatorNumber", i.id
    `;
    const measurements = await tx.$queryRaw<Measurement[]>(Prisma.sql`
      SELECT measurement.id, i."indicatorNumber", measurement."periodStart"::text, measurement."periodEnd"::text,
        measurement.numerator::text, measurement.denominator::text, measurement.value::text, measurement.classification,
        measurement."sourceNote", measurement."createdAt" AS "recordedAt",
        concat_ws(' ', recorder."firstName", recorder."lastName") AS "recordedBy",
        ${includeQuality ? measurementFollowUpColumn : Prisma.sql`NULL AS "qualityEvent"`}
      FROM "QaIndicator" i JOIN "QaMeasurement" measurement
        ON measurement."organizationId" = i."organizationId" AND measurement."indicatorId" = i.id
      JOIN "User" recorder
        ON recorder."organizationId" = measurement."organizationId" AND recorder.id = measurement."recordedByUserId"
      ${includeQuality ? measurementFollowUpJoins(generatedAt.slice(0, 10)) : Prisma.empty}
      WHERE i."organizationId" = ${organizationId}::uuid AND i."planId" = ${planId}::uuid
      ORDER BY i."indicatorNumber", measurement."periodStart", measurement.id
    `);
    const reviews = includeReviews ? await tx.$queryRaw<Review[]>`
      SELECT r."reviewNumber", r.title, r.status, input."recordedAt", input.summary
      FROM "AuditEvent" event
      JOIN "ManagementReview" r ON r."organizationId" = event."organizationId" AND r.id = event."entityId"
      JOIN "ManagementReviewInput" input ON input."organizationId" = r."organizationId"
        AND input."managementReviewId" = r.id AND input.id::text = event.metadata->>'inputId'
      WHERE event."organizationId" = ${organizationId}::uuid AND event."entityType" = 'ManagementReview'
        AND event.action = 'MANAGEMENT_REVIEW_INPUT_RECORDED'
        AND event.metadata #>> '{qaSource,planId}' = ${planId}
        AND (${includeQuality} OR event.metadata #>> '{qaSource,includesQualityEvents}' = 'false')
      ORDER BY input."recordedAt", input.id
    ` : [];
    const history = await tx.$queryRaw<Array<{
      occurredAt: Date; action: string; entityId: string; metadata: unknown; actorName: string | null;
    }>>`
      SELECT a."occurredAt", a.action, a."entityId", a.metadata,
        NULLIF(concat_ws(' ', actor."firstName", actor."lastName"), '') AS "actorName"
      FROM "AuditEvent" a
      LEFT JOIN "User" actor ON actor."organizationId" = a."organizationId" AND actor.id = a."actorUserId"
      WHERE a."organizationId" = ${organizationId}::uuid AND (
        (a."entityType" = 'QaPlan' AND a."entityId" = ${planId}::uuid
          AND a.action IN ('QA_PLAN_CREATED', 'QA_OBJECTIVE_ADDED', 'QA_PLAN_TRANSITION'))
        OR (a."entityType" = 'QaIndicator' AND a.action = 'QA_INDICATOR_CREATED' AND EXISTS (
          SELECT 1 FROM "QaIndicator" i WHERE i."organizationId" = a."organizationId"
            AND i."planId" = ${planId}::uuid AND i.id = a."entityId"
        ))
        OR (a."entityType" = 'QaMeasurement' AND a.action = 'QA_MEASUREMENT_RECORDED' AND EXISTS (
          SELECT 1 FROM "QaMeasurement" m JOIN "QaIndicator" i
            ON i."organizationId" = m."organizationId" AND i.id = m."indicatorId"
          WHERE m."organizationId" = a."organizationId" AND i."planId" = ${planId}::uuid AND m.id = a."entityId"
        ))
      )
      ORDER BY a."occurredAt", a.id
    `;
    const events = measurements.flatMap(row => row.qualityEvent ? [{ measurementId: row.id, ...row.qualityEvent }] : []);
    const sections = [
      table("Program", ["Status", "Period", "Dates", "Owner", "Annual parent ID", "Record version"], [[
        plan.status, plan.periodType, `${plan.periodStart} to ${plan.periodEnd}`, plan.owner, plan.annualPlanId, plan.lockVersion,
      ]]),
      table("Quality objectives", ["Objective", "Description", "Phase", "Owner", "Review due"], objectives.map(o => [
        o.title, o.description, o.phase, o.owner, o.reviewDueOn,
      ])),
      table("Indicator definitions", ["Indicator", "Description", "Phase and owner", "Frequency", "Type",
        "Numerator or value definition", "Denominator definition", "Direction", "Target", "Warning threshold"], indicators.map(i => [
        `${i.indicatorNumber} · ${i.title}`, i.description, `${i.phase} · ${i.owner}`, i.frequency, i.measurementType,
        i.numeratorDefinition, i.denominatorDefinition, i.direction, i.target, i.warningThreshold,
      ])),
      table("Measurement history and source notes", ["Measurement ID", "Indicator", "Period", "Numerator", "Denominator", "Value",
        "Classification", "Source documentation", "Recorded by", "Recorded at (UTC)"], measurements.map(m => [
        m.id, m.indicatorNumber, `${m.periodStart} to ${m.periodEnd}`, m.numerator, m.denominator, m.value,
        m.classification, m.sourceNote, m.recordedBy, m.recordedAt.toISOString(),
      ])),
      includeQuality ? table("Linked Quality Events", ["Measurement ID", "Event", "Severity", "Status", "Owner", "Due", "Root cause", "Closed"],
        events.map(e => [e.measurementId, e.eventNumber, e.severity, e.status, e.ownerName, e.dueAt,
          e.investigation ? `${e.investigation.method}: ${e.investigation.rootCause}` : null, e.closedAt]))
        : "<section><h2>Linked Quality Events and CAPA</h2><p>Restricted by export permissions.</p></section>",
      includeQuality ? table("Corrective and preventive actions", ["Event", "Type", "Action", "Owner", "Due", "Status", "Effectiveness"],
        events.flatMap(e => e.actions.map(a => [e.eventNumber, a.actionType, a.description, a.ownerName,
          a.dueAt, a.overdue ? "OPEN · Overdue" : a.status, a.effectiveness]))) : "",
      includeReviews ? table("Management review inputs", ["Review", "Title", "Status", "Captured at (UTC)", "Summary"],
        reviews.map(r => [r.reviewNumber, r.title, r.status, r.recordedAt.toISOString(), r.summary]))
        : "<section><h2>Management review inputs</h2><p>Restricted by export permissions.</p></section>",
      includeReviews && !includeQuality ? "<p>Management review inputs containing Quality Event metrics are restricted.</p>" : "",
      table("QA audit and approval history", ["Recorded at (UTC)", "Action", "Record ID", "Actor", "Details"], history.map(a => [
        a.occurredAt.toISOString(), a.action, a.entityId,
        a.actorName, JSON.stringify(a.metadata),
      ])),
    ];
    const displayTitle = escapeHtml(`${plan.planNumber} · ${plan.title}`);
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>QA inspection evidence · ${displayTitle}</title>
<style>
body{margin:2rem auto;max-width:110rem;padding:0 1rem;font:15px system-ui,sans-serif;color:#17213a}
section{margin:2rem 0;overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:.88rem}
th,td{border:1px solid #aeb9cb;padding:.45rem;text-align:left;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap}
th{background:#eef3fb}h2{font-size:1.15rem}
@media print{body{margin:0;max-width:none;padding:0}thead{display:table-header-group}tr{break-inside:avoid}}
</style></head><body><header><h1>QA inspection evidence</h1><p>${displayTitle}</p>
<p>Program ID ${escapeHtml(plan.id)} · Generated ${escapeHtml(generatedAt)} UTC</p></header>
<main>${sections.join("")}</main></body></html>`;

    await tx.auditEvent.create({ data: {
      organizationId, actorUserId: context.userId, action: "QA_INSPECTION_EVIDENCE_EXPORTED",
      entityType: "QaPlan", entityId: plan.id,
      metadata: {
        generatedAt, includeQuality, includeReviews, measurements: measurements.length, planVersion: plan.lockVersion,
        sha256: createHash("sha256").update(html, "utf8").digest("hex"),
      },
    } });
    return { html, filename: `qa-inspection-${plan.id}.html` };
  }, { isolationLevel: "RepeatableRead" });
}
