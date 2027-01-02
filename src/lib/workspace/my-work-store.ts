import { requirementWorkProjection } from "../audits/requirement-accountability";
import { lotWorkProjection } from "../inventory/lot-accountability";
import { supplierWorkProjection } from "../inventory/supplier-qualification-assignment";
import { equipmentWorkProjection } from "../equipment/assignment";
import { validationWorkProjection } from "../laboratory/validation-assignment";
import { currentPtAssignmentJoin } from "../laboratory/pt-work-assignment";
import { Prisma } from "@prisma/client";
import { currentAuditAssignmentJoin } from "@/lib/audits/audit-work-assignment";
import { qaScheduleAttentionQuery } from "@/lib/qa/schedule-attention-query";
import { db } from "@/lib/db";
import { readCustomerModuleEntitlements } from "@/lib/platform/customer-module-entitlements";
import { allowedSupervisorSources, canFilterSupervisorPersonnel, type SupervisorWorkFilter, type SupervisorWorkItem, type SupervisorWorkPage, type SupervisorOption } from "./supervisor-work";
import type { AuthorizationContext } from "@/lib/security/authorization";
import { allowedMyWorkSources, myWorkPageSize, type MyWorkFilter, type MyWorkPage, type MyWorkSource, type MyWorkPriority, type MyWorkItem } from "./my-work";

// Read-only projections of the existing personal queues. No evidence, course
// contents, credentials, completion details, or reviewer/employee PII are returned.
function projection(source: Exclude<MyWorkSource,"QA_OBJECTIVE"|"QA_MEASUREMENT"|"EQUIPMENT"|"SUPPLIER_QUALIFICATION"|"INVENTORY_LOT"|"ACCREDITATION_REQUIREMENT">, organizationId: string, personal: { userId: string; employeeId: string | null } | null): Prisma.Sql {
  const none = Prisma.sql`NULL::uuid`;
  const only = (column: Prisma.Sql, id: string | null) => personal ? Prisma.sql`AND ${column}=${id}::uuid` : Prisma.empty;
  switch (source) {
    case "TRAINING": return Prisma.sql`
      SELECT 'TRAINING'::text AS source, a.id, ${none} AS "parentId", c.code AS reference, c.title,
        CASE WHEN pv.id IS NOT NULL AND passed.present THEN 'Passed; awaiting manager verification'
          WHEN pv.id IS NOT NULL THEN 'Assigned course'
          WHEN c.code IN ('DEMO-HIPAA','DEMO-BBP') THEN 'Practice available'
          ELSE 'Assigned; follow training plan' END AS stage,
        a."dueAt"::timestamp AT TIME ZONE 'UTC' AS deadline, true AS calendar_day,
        pv.id IS NOT NULL AND passed.present AS waiting, false AS attention, ${none}, a."employeeId"
      FROM "TrainingAssignment" a
      JOIN "TrainingCourse" c ON c."organizationId"=a."organizationId" AND c.id=a."courseId"
      LEFT JOIN "TrainingCoursePublishedVersion" pv ON pv."organizationId"=a."organizationId" AND pv."courseId"=a."courseId" AND pv.id=a."publishedVersionId"
      CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM "TrainingAssessmentAttempt" t
        WHERE t."organizationId"=a."organizationId" AND t."employeeId"=a."employeeId"
          AND t."assignmentId"=a.id AND t."courseId"=a."courseId" AND t."publishedVersionId"=a."publishedVersionId" AND t.passed) AS present) passed
      WHERE a."organizationId"=${organizationId}::uuid ${only(Prisma.sql`a."employeeId"`,personal?.employeeId??null)} AND a.status='ASSIGNED'`;
    case "PERIODIC_REVIEW": return Prisma.sql`
      SELECT 'PERIODIC_REVIEW', t.id, ${none}, d."documentNumber"||' · v'||v."revisionLabel", d.title,
        'Pending periodic review', t."dueAt", true, false, false, t."assignedToUserId", ${none}
      FROM "DocumentReviewTask" t JOIN "Document" d ON d."organizationId"=t."organizationId" AND d.id=t."documentId"
      JOIN "DocumentVersion" v ON v."organizationId"=t."organizationId" AND v.id=t."documentVersionId"
      WHERE t."organizationId"=${organizationId}::uuid ${only(Prisma.sql`t."assignedToUserId"`,personal?.userId??null)}
        AND t.status='PENDING' AND v.status='EFFECTIVE' AND d."currentVersionId"=t."documentVersionId"`;
    case "ACKNOWLEDGMENT": return Prisma.sql`
      SELECT 'ACKNOWLEDGMENT', a.id, ${none}, d."documentNumber"||' · v'||v."revisionLabel", d.title,
        'Read and acknowledge', a."dueAt", false, false, false, a."assignedToUserId", ${none}
      FROM "AcknowledgmentAssignment" a JOIN "Document" d ON d."organizationId"=a."organizationId" AND d.id=a."documentId"
      JOIN "DocumentVersion" v ON v."organizationId"=a."organizationId" AND v.id=a."documentVersionId"
      WHERE a."organizationId"=${organizationId}::uuid ${only(Prisma.sql`a."assignedToUserId"`,personal?.userId??null)} AND a.status='ASSIGNED' AND v.status='EFFECTIVE'`;
    case "CAPA": return Prisma.sql`
      SELECT 'CAPA', a.id, q.id, q."eventNumber", left(a.description,240),
        CASE WHEN a.status='OPEN' THEN 'Open action' WHEN checks.failed THEN 'Failed effectiveness check' ELSE 'Awaiting passing effectiveness check' END,
        CASE WHEN a.status='OPEN' THEN a."dueAt"::timestamp AT TIME ZONE 'UTC' ELSE NULL::timestamptz END,
        true, false, a.status='COMPLETED', a."ownerUserId", ${none}
      FROM "QualityCapaAction" a JOIN "QualityEvent" q ON q."organizationId"=a."organizationId" AND q.id=a."eventId"
      LEFT JOIN LATERAL (SELECT bool_or(c.result='PASS') AS passed,bool_or(c.result='FAIL') AS failed
        FROM "QualityEffectivenessCheck" c WHERE c."organizationId"=a."organizationId" AND c."eventId"=a."eventId" AND c."capaActionId"=a.id AND a.status='COMPLETED') checks ON true
      WHERE a."organizationId"=${organizationId}::uuid ${only(Prisma.sql`a."ownerUserId"`,personal?.userId??null)} AND q.status<>'CLOSED'
        AND (a.status='OPEN' OR checks.passed IS NOT TRUE)`;
    case "INTERNAL_AUDIT":
    case "AUDIT_FINDING": {
      const finding=source==="AUDIT_FINDING";
      // Assignment revisions are the only ownership authority. Unassigned
      // active records appear in supervisor oversight, never in personal work.
      return Prisma.sql`
      SELECT ${source}::text,${finding?Prisma.sql`f.id`:Prisma.sql`a.id`},a.id,
        ${finding?Prisma.sql`a."auditNumber"||' · '||f."findingNumber"`:Prisma.sql`a."auditNumber"`},left(a.title,240),
        CASE WHEN h.version IS NULL THEN 'Assignment required'
          WHEN assignment_owner.status <> 'ACTIVE' THEN 'Owner unavailable; reassignment required'
          ELSE ${finding?Prisma.sql`CASE f.status WHEN 'UNDER_REVIEW' THEN 'Finding under review' ELSE 'Open finding' END`:Prisma.sql`CASE a.status WHEN 'PLANNED' THEN 'Planned audit' ELSE 'Audit in progress' END`} END,
        h."dueOn"::timestamp AT TIME ZONE 'UTC',true,false,
        h.version IS NULL OR assignment_owner.status <> 'ACTIVE' ${finding?Prisma.sql`OR f.severity IN ('MAJOR','CRITICAL')`:Prisma.empty},h."ownerUserId",${none}
      FROM "Audit" a ${finding?Prisma.sql`JOIN "AuditFinding" f ON f."organizationId"=a."organizationId" AND f."auditId"=a.id`:Prisma.empty}
      ${currentAuditAssignmentJoin(Prisma.sql`a`,finding?Prisma.sql`f.id`:null)}
      WHERE a."organizationId"=${organizationId}::uuid
        AND ${finding?Prisma.sql`a.status='IN_PROGRESS' AND f.status<>'CLOSED'`:Prisma.sql`a.status IN ('PLANNED','IN_PROGRESS')`}
        ${only(Prisma.sql`h."ownerUserId"`,personal?.userId??null)}`;
    }
    case "VALIDATION_PROJECT": return Prisma.sql`
      SELECT 'VALIDATION_PROJECT',v.id,v.id,v."projectNumber",v.title,v.stage,
        v."dueOn"::timestamp AT TIME ZONE 'UTC',true,false,v.attention,v."ownerUserId",${none}
      FROM (${validationWorkProjection(organizationId,personal?.userId)}) v`;
    case "PT_EVENT": return Prisma.sql`
      SELECT 'PT_EVENT',e.id,p.id,p."programCode"||' · '||e."eventCode",'Proficiency testing event',
        CASE WHEN h.version IS NULL THEN 'Assignment required'
          WHEN assignment_owner.status<>'ACTIVE' THEN 'Owner unavailable; reassignment required'
          WHEN e.status IN ('SCHEDULED','OPEN') AND COALESCE(h."dueAt",e."dueAt") IS NULL THEN 'Submission deadline not recorded'
          WHEN e.status='SCHEDULED' THEN 'Scheduled PT event'
          WHEN e.status='OPEN' THEN 'Awaiting PT submission'
          WHEN e.status='SUBMITTED' THEN 'Awaiting provider score'
          WHEN s.outcome='UNSATISFACTORY' THEN 'Unsatisfactory PT awaiting closure'
          ELSE 'Scored PT awaiting closure' END,
        CASE WHEN e.status IN ('SCHEDULED','OPEN') THEN COALESCE(h."dueAt",e."dueAt") ELSE NULL::timestamptz END,
        false,e.status='SUBMITTED' AND h.version IS NOT NULL AND assignment_owner.status='ACTIVE',
        h.version IS NULL OR assignment_owner.status<>'ACTIVE' OR e.status='SCORED' OR
          (e.status IN ('SCHEDULED','OPEN') AND COALESCE(h."dueAt",e."dueAt") IS NULL),h."ownerUserId",${none}
      FROM "ProficiencyTestingEvent" e JOIN "ProficiencyTestingProgram" p ON p."organizationId"=e."organizationId" AND p.id=e."proficiencyTestingProgramId"
      LEFT JOIN "ProficiencyTestingScore" s ON s."organizationId"=e."organizationId" AND s."proficiencyTestingEventId"=e.id
      ${currentPtAssignmentJoin(Prisma.sql`e`)}
      WHERE e."organizationId"=${organizationId}::uuid AND e.status NOT IN ('CLOSED','CANCELLED')
        ${personal?Prisma.sql`AND assignment_owner.status='ACTIVE'`:Prisma.empty}
        ${only(Prisma.sql`h."ownerUserId"`,personal?.userId??null)}`;
    case "RISK_REVIEW": return Prisma.sql`
      SELECT 'RISK_REVIEW',r.id,r.id,r."riskNumber",r.title,
        CASE WHEN a.score>=10 AND a.disposition<>'ACCEPTED' THEN 'High or critical risk under review' ELSE 'Scheduled risk reassessment' END,
        a."reviewDueAt"::timestamp AT TIME ZONE 'UTC',true,false,a.score>=10 AND a.disposition<>'ACCEPTED',a."ownerUserId",${none}
      FROM "RiskRecord" r JOIN LATERAL (SELECT a."reviewDueAt",a.disposition,a.score,a."ownerUserId" FROM "RiskAssessment" a
        WHERE a."organizationId"=r."organizationId" AND a."riskId"=r.id ORDER BY a.revision DESC LIMIT 1) a ON true
      WHERE r."organizationId"=${organizationId}::uuid AND a.disposition<>'RETIRED' ${only(Prisma.sql`a."ownerUserId"`,personal?.userId??null)}`;
    case "MANAGEMENT_REVIEW": return Prisma.sql`
      SELECT 'MANAGEMENT_REVIEW', a.id, r.id, r."reviewNumber", left(a.description,240),
        CASE WHEN a.status='IN_PROGRESS' THEN 'In progress' ELSE 'Open follow-up' END, a."dueAt", false, false, false, a."ownerUserId", ${none}
      FROM "ManagementReviewAction" a JOIN "ManagementReview" r ON r."organizationId"=a."organizationId" AND r.id=a."managementReviewId"
      WHERE a."organizationId"=${organizationId}::uuid ${only(Prisma.sql`a."ownerUserId"`,personal?.userId??null)} AND a.status IN ('OPEN','IN_PROGRESS')`;
  }
}

export async function listMyWork(context: AuthorizationContext, filter: MyWorkFilter, now = new Date()): Promise<MyWorkPage> {
  if (context.userState !== "ACTIVE") throw new Error("Access denied");
  const { organizationId, userId } = context;
  return db.$transaction(async tx => {
    // Active employee self-service is independent of training management grants;
    // linked commercial tenants still require the effective training entitlement.
    const linked = await tx.$queryRaw<{id:string}[]>`SELECT id FROM "CustomerAccount" WHERE "organizationId"=${organizationId}::uuid LIMIT 1`;
    const entitlement = linked.length ? await readCustomerModuleEntitlements(tx, { organizationId }, now, "training") : null;
    const trainingEntitled = !linked.length || entitlement?.modules.some(module => module.key === "training" && module.entitled) === true;
    const employees = trainingEntitled ? await tx.$queryRaw<{id:string;status:string}[]>`
      SELECT e.id,e.status::text FROM "TrainingEmployeeUserLink" l JOIN "Employee" e
        ON e."organizationId"=l."organizationId" AND e.id=l."employeeId"
      WHERE l."organizationId"=${organizationId}::uuid AND l."userId"=${userId}::uuid LIMIT 2
    ` : [];
    const employeeId = employees.length === 1 && employees[0].status === "ACTIVE" ? employees[0].id : null;
    const availableSources = allowedMyWorkSources(context, employeeId !== null);
    if (filter.source !== "ALL" && !availableSources.includes(filter.source)) throw new Error("Access denied");
    const observedAt=now.toISOString();
    if (!availableSources.length) return { observedAt, availableSources, sourceCounts:{}, priorityCounts:{}, total:0, matched:0,page:filter.page,pageSize:myWorkPageSize,items:[] };
    // Query only permitted source tables. A single repeatable-read observation
    // returns exact global category/priority counts and a bounded filtered page.
    const result=await readWork(tx,organizationId,availableSources,filter,now,{userId,employeeId});
    return { ...result,observedAt,availableSources,page:filter.page,pageSize:myWorkPageSize };
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}

async function readWork<T extends MyWorkItem=MyWorkItem>(
  tx: Prisma.TransactionClient, organizationId: string, availableSources: MyWorkSource[], filter: SupervisorWorkFilter,
  now: Date, personal: {userId:string;employeeId:string|null}|null, personnelFilters = false
) {
  const parts=availableSources.filter(source=>source!=="QA_OBJECTIVE"&&source!=="QA_MEASUREMENT"&&source!=="EQUIPMENT"&&source!=="SUPPLIER_QUALIFICATION"&&source!=="INVENTORY_LOT"&&source!=="ACCREDITATION_REQUIREMENT").map(source=>projection(source,organizationId,personal));
  if(availableSources.includes("EQUIPMENT"))parts.push(Prisma.sql`
      SELECT 'EQUIPMENT',w.id,w.id,w."equipmentNumber",w.title,w.stage,w."dueOn"::timestamp AT TIME ZONE 'UTC',
        true,false,w.attention,w."ownerUserId",NULL::uuid
      FROM (${equipmentWorkProjection(organizationId,now.toISOString().slice(0,10),personal?.userId)}) w`);
  if(availableSources.includes("SUPPLIER_QUALIFICATION"))parts.push(Prisma.sql`
      SELECT 'SUPPLIER_QUALIFICATION',w.id,w.id,w."supplierNumber",w.title,w.stage,w."dueOn"::timestamp AT TIME ZONE 'UTC',
        true,false,w.attention,w."ownerUserId",NULL::uuid
      FROM (${supplierWorkProjection(organizationId,now.toISOString().slice(0,10),personal?.userId)}) w`);
  if(availableSources.includes("INVENTORY_LOT"))parts.push(Prisma.sql`
      SELECT 'INVENTORY_LOT',w.id,w.id,w.reference,w.title,w.stage,w."dueOn"::timestamp AT TIME ZONE 'UTC',
        true,false,w.attention,w."ownerUserId",NULL::uuid
      FROM (${lotWorkProjection(organizationId,now.toISOString().slice(0,10),personal?.userId)}) w`);
  if(availableSources.includes("ACCREDITATION_REQUIREMENT"))parts.push(Prisma.sql`
      SELECT 'ACCREDITATION_REQUIREMENT',w.id,w."programId",w.reference,w.title,w.stage,w."nextExpiry",
        false,false,w.attention,w."ownerUserId",NULL::uuid
      FROM (${requirementWorkProjection(organizationId,now,personal?.userId)}) w
      WHERE w.attention OR w."nextExpiry" IS NOT NULL`);
  // Both QA work types share one query; personal ownership is pushed into the
  // source projection before aggregating measurement ranges.
  const qaSources=availableSources.filter(source=>source==="QA_OBJECTIVE"||source==="QA_MEASUREMENT");
  if(qaSources.length){
    const today=now.toISOString().slice(0,10);
    parts.push(Prisma.sql`
      SELECT CASE kind WHEN 'OBJECTIVE' THEN 'QA_OBJECTIVE' ELSE 'QA_MEASUREMENT' END,id,"planId","workReference",title,
        CASE WHEN kind='OBJECTIVE' THEN 'Objective review not recorded' WHEN "dueOn"> ${today}::date THEN 'Next measurement window'
          ELSE 'Incomplete measurement window' END,
        "dueOn"::timestamp AT TIME ZONE 'UTC',true,false,false,"ownerUserId",NULL::uuid
      FROM (${qaScheduleAttentionQuery(organizationId,today,{includeUpcoming:true,ownerUserId:personal?.userId})}) qa
      WHERE (kind='OBJECTIVE' AND ${qaSources.includes("QA_OBJECTIVE")}) OR (kind='MEASUREMENT' AND ${qaSources.includes("QA_MEASUREMENT")})`);
  }
  // A verified training-employee identity link is used for nontraining owner
  // filtering. No email matching, no legacy link inference, no duplicate rows.
  const ownerEmployee=personnelFilters ? Prisma.sql`COALESCE(w.employee_id,l."employeeId")` : Prisma.sql`w.employee_id`;
  const joins=personal?Prisma.empty:Prisma.sql`
    LEFT JOIN "User" u ON u."organizationId"=${organizationId}::uuid AND u.id=w.owner_user_id
    ${personnelFilters?Prisma.sql`LEFT JOIN "TrainingEmployeeUserLink" l ON l."organizationId"=${organizationId}::uuid AND l."userId"=w.owner_user_id`:Prisma.empty}
    ${personnelFilters?Prisma.sql`LEFT JOIN "Employee" e ON e."organizationId"=${organizationId}::uuid AND e.id=${ownerEmployee}`:Prisma.empty}
  `;
  const owner=personal?Prisma.sql`NULL::text`:Prisma.sql`CASE WHEN w.source='TRAINING'
    THEN ${personnelFilters?Prisma.sql`COALESCE(NULLIF(trim(concat_ws(' ',e."firstName",e."lastName")),''),'Unavailable employee')`:Prisma.sql`'Employee assignment'`}
    ELSE COALESCE(NULLIF(trim(concat_ws(' ',u."firstName",u."lastName")),''),'Unassigned or unavailable') END`;
  // Site and department must match the same current job assignment. Filters
  // narrow all categories before counts, and never expand grant authority.
  const narrowed=personnelFilters?Prisma.sql`
    WHERE (${filter.employeeId??null}::uuid IS NULL OR ${ownerEmployee}=${filter.employeeId??null}::uuid)
      AND ((${filter.siteId??null}::uuid IS NULL AND ${filter.departmentId??null}::uuid IS NULL) OR EXISTS (
        SELECT 1 FROM "EmployeeJobAssignment" j
        WHERE j."organizationId"=${organizationId}::uuid AND j."employeeId"=${ownerEmployee}
        AND j."assignedAt" <= (${now}::timestamptz AT TIME ZONE 'UTC')::date
        AND (j."endedAt" IS NULL OR j."endedAt" >= (${now}::timestamptz AT TIME ZONE 'UTC')::date)
        AND (${filter.siteId??null}::uuid IS NULL OR j."siteId"=${filter.siteId??null}::uuid)
        AND (${filter.departmentId??null}::uuid IS NULL OR j."departmentId"=${filter.departmentId??null}::uuid)
      ))
  `:Prisma.empty;
    const [result] = await tx.$queryRaw<{
      sourceCounts: Partial<Record<MyWorkSource,number>>; priorityCounts: Partial<Record<MyWorkPriority,number>>;
      total:number; matched:number; items:T[];
    }[]>(Prisma.sql`
      WITH work(source,id,"parentId",reference,title,stage,deadline,calendar_day,waiting,attention,owner_user_id,employee_id) AS (
        ${Prisma.join(parts," UNION ALL ")}
      ), narrowed AS (
        SELECT w.*, ${owner} AS owner FROM work w ${joins} ${narrowed}
      ), classified AS (
        SELECT *, CASE WHEN waiting THEN 'WAITING'
          WHEN calendar_day AND (deadline AT TIME ZONE 'UTC')::date < (${now}::timestamptz AT TIME ZONE 'UTC')::date THEN 'OVERDUE'
          WHEN NOT calendar_day AND deadline < ${now}::timestamptz THEN 'OVERDUE'
          WHEN attention THEN 'ATTENTION'
          WHEN calendar_day AND (deadline AT TIME ZONE 'UTC')::date = (${now}::timestamptz AT TIME ZONE 'UTC')::date THEN 'DUE_SOON'
          WHEN NOT calendar_day AND deadline <= ${now}::timestamptz + interval '24 hours' THEN 'DUE_SOON'
          ELSE 'UPCOMING' END AS priority
        FROM narrowed
      ), filtered AS (
        SELECT *, CASE priority WHEN 'OVERDUE' THEN 0 WHEN 'ATTENTION' THEN 1 WHEN 'DUE_SOON' THEN 2 WHEN 'UPCOMING' THEN 3 ELSE 4 END AS rank
        FROM classified WHERE (${filter.source}='ALL' OR source=${filter.source})
          AND (${filter.priority}='ALL' OR priority=${filter.priority})
          AND strpos(lower(concat_ws(' ', reference,title,stage,owner)),lower(${filter.search}))>0
      ), page_rows AS (
        SELECT source,id,"parentId",reference,title,stage,to_char(deadline AT TIME ZONE 'UTC','YYYY-MM-DD') AS "dueOn",priority,rank,deadline${personal?Prisma.empty:Prisma.sql`,owner`}
        FROM filtered ORDER BY rank,deadline NULLS LAST,source,id LIMIT ${myWorkPageSize} OFFSET ${(filter.page-1)*myWorkPageSize}
      )
      SELECT (SELECT count(*)::int FROM classified) AS total,(SELECT count(*)::int FROM filtered) AS matched,
        COALESCE((SELECT jsonb_object_agg(source,n) FROM (SELECT source,count(*)::int AS n FROM classified GROUP BY source) s),'{}'::jsonb) AS "sourceCounts",
        COALESCE((SELECT jsonb_object_agg(priority,n) FROM (SELECT priority,count(*)::int AS n FROM classified GROUP BY priority) p),'{}'::jsonb) AS "priorityCounts",
        COALESCE((SELECT jsonb_agg(to_jsonb(page_rows)-'rank'-'deadline' ORDER BY rank,deadline NULLS LAST,source,id) FROM page_rows),'[]'::jsonb) AS items
    `);
    return result;
}

const optionLimit=500;
async function readSupervisorOptions(tx:Prisma.TransactionClient, organizationId:string):Promise<SupervisorWorkPage["options"]>{
  const [employees,sites,departments]=await Promise.all([
    tx.$queryRaw<SupervisorOption[]>`SELECT id,concat_ws(' · ', "employeeNumber",trim(concat_ws(' ', "firstName","lastName"))) label
      FROM "Employee" WHERE "organizationId"=${organizationId}::uuid ORDER BY "lastName","firstName",id LIMIT ${optionLimit+1}`,
    tx.$queryRaw<SupervisorOption[]>`SELECT id,name label FROM "Site" WHERE "organizationId"=${organizationId}::uuid ORDER BY name,id LIMIT ${optionLimit+1}`,
    tx.$queryRaw<SupervisorOption[]>`SELECT d.id,concat_ws(' · ',s.name,d.name) label FROM "Department" d LEFT JOIN "Site" s ON s."organizationId"=d."organizationId" AND s.id=d."siteId" WHERE d."organizationId"=${organizationId}::uuid ORDER BY d.name,d.id LIMIT ${optionLimit+1}`,
  ]);
  return {employees:employees.slice(0,optionLimit),sites:sites.slice(0,optionLimit),departments:departments.slice(0,optionLimit),truncated:[employees,sites,departments].some(rows=>rows.length>optionLimit)};
}

/** Read-only organization oversight. Personal work never accepts employee IDs.
 * No site/department-only grant is inherited from job assignment metadata. */
export async function listSupervisorWork(context:AuthorizationContext,filter:SupervisorWorkFilter,now=new Date()):Promise<SupervisorWorkPage>{
  const availableSources=allowedSupervisorSources(context);
  const personnelFilters=canFilterSupervisorPersonnel(context);
  if(!availableSources.length || (filter.source!=="ALL"&&!availableSources.includes(filter.source))
    || (!personnelFilters&&(filter.employeeId||filter.siteId||filter.departmentId)))throw new Error("Access denied");
  const {organizationId}=context;
  return db.$transaction(async tx=>{
    const result=await readWork<SupervisorWorkItem>(tx,organizationId,availableSources,filter,now,null,personnelFilters);
    const options=personnelFilters?await readSupervisorOptions(tx,organizationId):{employees:[],sites:[],departments:[],truncated:false};
    return {...result,observedAt:now.toISOString(),availableSources,page:filter.page,pageSize:myWorkPageSize,personnelFilters,options};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}
