import type { BillingTransactionReference } from "./help-support-request";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requirePlatformAuthorization, type PlatformAuthorizationContext } from "./authorization";
import { HelpSupportQueueConflictError, HelpSupportQueueValidationError } from "./help-support-queue";
import { writePlatformAudit } from "./subscriptions";

export const billingWorklistInput = z.object({
  status: z.enum(["ACTIVE","OPEN","ACKNOWLEDGED","CLOSED","ALL"]).default("ACTIVE"),
  focus: z.enum(["ALL","MINE","UNASSIGNED","OVERDUE","FOLLOW_UP_DUE"]).default("ALL"),
  page: z.string().regex(/^[1-9]\d{0,3}$/).transform(Number).default(1),
  format: z.literal("csv").optional(),
  invoiceId: z.string().uuid().optional(),
}).strict();
export const billingFollowUpHistoryInput=z.object({requestId:z.uuid(),before:z.uuid().optional()}).strict();
export const billingFollowUpInput = z.object({
  requestId: z.string().uuid(),
  assignmentRevision: z.number().int().nonnegative(),
  expectedSequence: z.number().int().nonnegative(),
  submissionKey: z.string().uuid(),
  outcome: z.enum(["WAITING_CUSTOMER","WAITING_INTERNAL","READY_TO_RESOLVE"]),
  nextFollowUpAt: z.string().datetime(),
  reason: z.string().trim().min(1).max(1000),
}).strict();
export type BillingWorklistInput = z.infer<typeof billingWorklistInput>;
export type BillingFollowUpInput = z.infer<typeof billingFollowUpInput>;
export type BillingFollowUpOutcome = BillingFollowUpInput["outcome"];
type SlaState = "NONE" | "ON_TRACK" | "OVERDUE" | "MET" | "LATE";
export type BillingWorklistItem = {
  id:string; organizationName:string; submittedByName:string; subject:string; description:string;
  category:"BILLING"; priority:string; status:"OPEN"|"ACKNOWLEDGED"|"CLOSED";
  applicationVersion:string|null;pageContext:string|null;browserFamily:string|null;correlationId:string|null;
  submittedAt:string;acknowledgedAt:string|null;closedAt:string|null;
  assignedToIdentityId:string|null;assigneeName:string|null;assignedAt:string|null;
  assignmentRevision:number; responseDueAt:string|null;closureDueAt:string|null;
  responseSlaState:SlaState;closureSlaState:SlaState; customerResolution:string|null;
  billingInvoiceNumber:string|null;billingInvoiceId?:string|null;billingTransaction?:BillingTransactionReference|null;linkedSupportCaseId:string|null;linkedSupportCaseNumber:string|null;
  ownerEligible:boolean; canFollowUp:boolean; followUpSequence:number; followUpOutcome:BillingFollowUpOutcome|null;
  nextFollowUpAt:string|null; followUpDue:boolean;
};
export type BillingWorklist = { asOf:string;items:BillingWorklistItem[];total:number;page:number;pageSize:number };
export type FollowUpHistoryItem = {
  id:string;assignmentRevision:number;sequence:number;actorName:string;outcome:BillingFollowUpOutcome;
  nextFollowUpAt:Date;recordedAt:Date;reason:string;
};
export class BillingWorklistLimit extends Error {}
export class BillingWorklistNotFound extends Error {}

export function authorizeBillingWorklist(context:PlatformAuthorizationContext) {
  requirePlatformAuthorization(context,{permission:"platform.support.request"});
  requirePlatformAuthorization(context,{permission:"platform.subscription.read"});
}

export async function readBillingWorklist(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:BillingWorklistInput):Promise<BillingWorklist> {
  authorizeBillingWorklist(context);
  const limit=input.format?10001:50;
  const offset=input.format?0:(input.page-1)*50;
  const [data]=await tx.$queryRaw<{asOf:Date;items:BillingWorklistItem[];total:number}[]>(Prisma.sql`
    WITH queue AS (
      SELECT h."id",o."displayName" AS "organizationName",
        CONCAT_WS(' ',u."firstName",u."lastName") AS "submittedByName",
        h."subject",h."description",h."category",h."priority",h."status"::text AS "status",
        h."applicationVersion",h."pageContext",h."browserFamily",h."correlationId",
        h."submittedAt",h."acknowledgedAt",h."closedAt",h."assignedToIdentityId",
        CONCAT_WS(' ',au."firstName",au."lastName") AS "assigneeName",
        h."assignedAt",h."assignmentRevision",h."responseDueAt",h."closureDueAt",
        CASE WHEN h."responseDueAt" IS NULL THEN 'NONE'
          WHEN h."acknowledgedAt" IS NOT NULL THEN CASE WHEN h."acknowledgedAt"<=h."responseDueAt" THEN 'MET' ELSE 'LATE' END
          WHEN h."responseDueAt"<CURRENT_TIMESTAMP THEN 'OVERDUE' ELSE 'ON_TRACK' END AS "responseSlaState",
        CASE WHEN h."closureDueAt" IS NULL THEN 'NONE'
          WHEN h."closedAt" IS NOT NULL THEN CASE WHEN h."closedAt"<=h."closureDueAt" THEN 'MET' ELSE 'LATE' END
          WHEN h."closureDueAt"<CURRENT_TIMESTAMP THEN 'OVERDUE' ELSE 'ON_TRACK' END AS "closureSlaState",
        r."message" AS "customerResolution",i."invoiceNumber"::text AS "billingInvoiceNumber",
        i."id" AS "billingInvoiceId",
        CASE WHEN i."id" IS NOT NULL AND h."billingPaymentId" IS NOT NULL THEN jsonb_build_object('kind','receipt','id',h."billingPaymentId")
             WHEN i."id" IS NOT NULL AND h."billingCreditId" IS NOT NULL THEN jsonb_build_object('kind','credit','id',h."billingCreditId") END AS "billingTransaction",
        sc."id" AS "linkedSupportCaseId",sc."caseNumber" AS "linkedSupportCaseNumber",
        EXISTS(SELECT 1 FROM "PlatformMembership" pm WHERE pm."identityId"=pi."id" AND pi."status"='ACTIVE' AND pm."status"='ACTIVE'
          AND 2=(SELECT count(DISTINCT pp."key") FROM "PlatformMembershipRole" pmr
            JOIN "PlatformRolePermission" prp ON prp."roleId"=pmr."roleId"
            JOIN "PlatformPermission" pp ON pp."id"=prp."permissionId"
            WHERE pmr."membershipId"=pm."id" AND pp."key" IN ('platform.support.request','platform.subscription.read'))) AS "ownerEligible",
        COALESCE(f."sequence",0) AS "followUpSequence",f."outcome" AS "followUpOutcome",f."nextFollowUpAt",
        COALESCE(h."status"<>'CLOSED' AND f."nextFollowUpAt"<=CURRENT_TIMESTAMP,false) AS "followUpDue"
      FROM "HelpSupportRequest" h
      JOIN "Organization" o ON o."id"=h."organizationId"
      JOIN "User" u ON u."id"=h."submittedByUserId" AND u."organizationId"=h."organizationId"
      LEFT JOIN "PlatformIdentity" pi ON pi."id"=h."assignedToIdentityId"
      LEFT JOIN "User" au ON au."id"=pi."sourceUserId"
      LEFT JOIN "CommercialInvoice" i ON i."id"=h."billingInvoiceId" AND i."issuedAt" IS NOT NULL AND EXISTS (
        SELECT 1 FROM "CustomerAccount" a WHERE a."id"=i."customerAccountId" AND a."organizationId"=h."organizationId")
      LEFT JOIN "BillingSupportResolution" r ON r."requestId"=h."id"
      LEFT JOIN "SupportCase" sc ON sc."sourceHelpSupportRequestId"=h."id"
      LEFT JOIN LATERAL (
        SELECT f."sequence",f."outcome",f."nextFollowUpAt" FROM "BillingSupportFollowUp" f
        WHERE f."requestId"=h."id" AND f."assignmentRevision"=h."assignmentRevision"
        ORDER BY f."sequence" DESC LIMIT 1
      ) f ON true
      WHERE h."category"='BILLING'
        ${input.invoiceId?Prisma.sql`AND i."id"=${input.invoiceId}::uuid`:Prisma.empty}
        AND (${input.status}='ALL' OR (${input.status}='ACTIVE' AND h."status"<>'CLOSED') OR h."status"::text=${input.status})
    ), filtered AS (
      SELECT q.*,COALESCE(q."status"<>'CLOSED' AND q."ownerEligible" AND q."assignedToIdentityId"=${context.platformIdentityId}::uuid,false) AS "canFollowUp"
      FROM queue q WHERE ${input.focus}='ALL'
        OR (${input.focus}='MINE' AND q."assignedToIdentityId"=${context.platformIdentityId}::uuid)
        OR (${input.focus}='UNASSIGNED' AND q."status"<>'CLOSED' AND NOT q."ownerEligible")
        OR (${input.focus}='OVERDUE' AND (q."responseSlaState"='OVERDUE' OR q."closureSlaState"='OVERDUE'))
        OR (${input.focus}='FOLLOW_UP_DUE' AND q."followUpDue")
    ), page AS (
      SELECT *,row_number() OVER(ORDER BY "followUpDue" DESC,
        ("responseSlaState"='OVERDUE' OR "closureSlaState"='OVERDUE') DESC,
        CASE "priority" WHEN 'HIGH' THEN 0 WHEN 'NORMAL' THEN 1 ELSE 2 END,"submittedAt","id") AS ord
      FROM filtered ORDER BY ord LIMIT ${limit} OFFSET ${offset}
    )
    SELECT CURRENT_TIMESTAMP AS "asOf",(SELECT count(*)::int FROM filtered) AS total,
      COALESCE(jsonb_agg(to_jsonb(page)-'ord' ORDER BY ord),'[]'::jsonb) AS items FROM page
  `);
  if(input.format && data.total>10000)throw new BillingWorklistLimit();
  return {...data,asOf:data.asOf.toISOString(),page:input.page,pageSize:50};
}

export function billingWorklistCsv(report:BillingWorklist,input:BillingWorklistInput) {
  // Deliberately exclude submitted text, requester identity, internal reasons and published responses.
  const utc=(value:string|null)=>value?new Date(value).toISOString():null;
  return [["Snapshot UTC","Status filter","Focus filter","Request ID","Organization","Status","Priority","Invoice",
    "Owner","Owner eligible","Assignment revision","Submitted UTC","Response due UTC","Response SLA","Closure due UTC","Closure SLA",
    "Current follow-up outcome","Next follow-up UTC","Follow-up due","Transaction kind","Transaction ID"],
    ...report.items.map(r=>[report.asOf,input.status,input.focus,r.id,r.organizationName,r.status,r.priority,r.billingInvoiceNumber,
      r.assigneeName,r.ownerEligible,r.assignmentRevision,utc(r.submittedAt),utc(r.responseDueAt),r.responseSlaState,utc(r.closureDueAt),r.closureSlaState,
      r.followUpOutcome,utc(r.nextFollowUpAt),r.followUpDue,r.billingTransaction?.kind??null,r.billingTransaction?.id??null])];
}

export async function readBillingFollowUpHistory(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,requestId:string,before?:string) {
  authorizeBillingWorklist(context);
  const [request]=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "HelpSupportRequest" WHERE "id"=${requestId}::uuid AND "category"='BILLING'`;
  if(!request)throw new BillingWorklistNotFound();
  const [cursor]=before?await tx.$queryRaw<{assignmentRevision:number;sequence:number}[]>`
    SELECT "assignmentRevision","sequence" FROM "BillingSupportFollowUp"
    WHERE "requestId"=${requestId}::uuid AND id=${before}::uuid`:[];
  if(before&&!cursor)throw new BillingWorklistNotFound();
  const rows=await tx.$queryRaw<FollowUpHistoryItem[]>(Prisma.sql`
    SELECT f."id",f."assignmentRevision",f."sequence",CONCAT_WS(' ',u."firstName",u."lastName") AS "actorName",
      f."outcome",f."nextFollowUpAt",f."recordedAt",f."reason"
    FROM "BillingSupportFollowUp" f JOIN "PlatformIdentity" p ON p."id"=f."actorIdentityId"
    JOIN "User" u ON u."id"=p."sourceUserId" WHERE f."requestId"=${requestId}::uuid
      ${cursor?Prisma.sql`AND (f."assignmentRevision",f."sequence")<(${cursor.assignmentRevision},${cursor.sequence})`:Prisma.empty}
    ORDER BY f."assignmentRevision" DESC,f."sequence" DESC LIMIT 21
  `);
  // Keep data as an array for existing readers, and return a scoped
  // immutable continuation cursor only when another page exists.
  const data=rows.slice(0,20);
  return {data,nextBefore:rows.length>20?data.at(-1)!.id:null};
}

export async function recordBillingFollowUp(tx:Prisma.TransactionClient,context:PlatformAuthorizationContext,input:BillingFollowUpInput) {
  authorizeBillingWorklist(context);
  const [request]=await tx.$queryRaw<{category:string;status:string;assignedToIdentityId:string|null;assignmentRevision:number;now:Date}[]>`
    SELECT "category","status"::text,"assignedToIdentityId","assignmentRevision",CURRENT_TIMESTAMP AS "now"
    FROM "HelpSupportRequest" WHERE "id"=${input.requestId}::uuid FOR UPDATE
  `;
  if(!request||request.category!=="BILLING")throw new BillingWorklistNotFound();
  const due=new Date(input.nextFollowUpAt);
  const [duplicate]=await tx.$queryRaw<{id:string;requestId:string;actorIdentityId:string;actorMembershipId:string;assignmentRevision:number;sequence:number;outcome:string;nextFollowUpAt:Date;reason:string}[]>`
    SELECT "id","requestId","actorIdentityId","actorMembershipId","assignmentRevision","sequence","outcome","nextFollowUpAt","reason"
    FROM "BillingSupportFollowUp" WHERE "submissionKey"=${input.submissionKey}::uuid
  `;
  if(duplicate){
    if(duplicate.requestId===input.requestId&&duplicate.actorIdentityId===context.platformIdentityId&&duplicate.actorMembershipId===context.platformMembershipId
      &&duplicate.assignmentRevision===input.assignmentRevision&&duplicate.sequence===input.expectedSequence+1&&duplicate.outcome===input.outcome
      &&duplicate.nextFollowUpAt.getTime()===due.getTime()&&duplicate.reason===input.reason)return {id:duplicate.id,sequence:duplicate.sequence};
    throw new HelpSupportQueueConflictError("Follow-up submission already used; refresh before submitting.");
  }
  if(request.status==="CLOSED"||request.assignedToIdentityId!==context.platformIdentityId||request.assignmentRevision!==input.assignmentRevision)
    throw new HelpSupportQueueConflictError("Only the current billing assignee can record follow-up; refresh the request.");
  const [latest]=await tx.$queryRaw<{sequence:number}[]>`
    SELECT COALESCE(max("sequence"),0)::int AS sequence FROM "BillingSupportFollowUp"
    WHERE "requestId"=${input.requestId}::uuid AND "assignmentRevision"=${input.assignmentRevision}
  `;
  if(latest.sequence!==input.expectedSequence)throw new HelpSupportQueueConflictError("Follow-up history changed; refresh the request.");
  if(!Number.isFinite(due.getTime())||due<=request.now)throw new HelpSupportQueueValidationError("Next follow-up must be in the future.");
  const result=await tx.$queryRaw<{id:string;sequence:number}[]>`
    INSERT INTO "BillingSupportFollowUp" ("requestId","assignmentRevision","sequence","actorIdentityId","actorMembershipId",
      "submissionKey","outcome","nextFollowUpAt","reason")
    VALUES (${input.requestId}::uuid,${input.assignmentRevision},${input.expectedSequence+1},${context.platformIdentityId}::uuid,
      ${context.platformMembershipId}::uuid,${input.submissionKey}::uuid,${input.outcome},${due},${input.reason})
    ON CONFLICT ("submissionKey") DO NOTHING RETURNING "id","sequence"
  `;
  if(!result[0])throw new HelpSupportQueueConflictError("Follow-up submission already used; refresh before submitting.");
  await writePlatformAudit(tx,context,"billing.support.followup.recorded","HelpSupportRequest",input.requestId,"Internal billing follow-up recorded",
    {followUpId:result[0].id,assignmentRevision:input.assignmentRevision,sequence:result[0].sequence,outcome:input.outcome,nextFollowUpAt:due.toISOString()});
  return result[0];
}
