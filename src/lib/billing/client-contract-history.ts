import { Prisma } from "@prisma/client";
import { z } from "zod";
import { utcDate,utcDateFilter } from "./utc-date-filter";
import { recordedContractTermsColumns,type RecordedContractTerms } from "./client-contract-terms";

export const contractHistoryStatuses=["ALL","ACTIVE","SUSPENDED","EXPIRED","CANCELLED"] as const;
export const contractHistoryFilters=z.object({status:z.enum(contractHistoryStatuses).default("ALL"),start:utcDate.optional(),end:utcDate.optional()})
  .strict().refine(v=>!v.start||!v.end||v.start<=v.end);
export const contractHistoryInput=contractHistoryFilters.safeExtend({page:z.coerce.number().int().min(1).max(10000).default(1)});
export const contractHistoryPageSize=25,contractHistoryExportLimit=10000;
export type ClientContractRecord=RecordedContractTerms & {id:string;planVersion:number;activatedAt:Date|null;termState:"CURRENT"|"FUTURE"|"ENDED"};
export type ContractHistoryFilter=z.infer<typeof contractHistoryInput>;

/** Exclude unactivated drafts and proposals, including cancellations from
 * PENDING. An activated/suspended/expired record is historically contracted;
 * other cancellations require immutable lifecycle or issued-invoice evidence.
 * Do not expose internal approval metadata, proposal contents or actor IDs. */
function contractScope(accountId:string,filters:ContractHistoryFilter){
  return Prisma.sql`FROM "Subscription" s JOIN "PlanVersion" pv ON pv."id"=s."planVersionId" JOIN "Plan" p ON p."id"=pv."planId"
    LEFT JOIN LATERAL (SELECT min(c."changedAt") FILTER(WHERE c."toStatus"='ACTIVE') AS "activatedAt",
      COALESCE(bool_or(c."toStatus" IN ('ACTIVE','SUSPENDED') OR c."fromStatus" IN ('ACTIVE','SUSPENDED')),false) AS contracted
      FROM "SubscriptionChange" c WHERE c."subscriptionId"=s.id) lifecycle ON true
    WHERE s."customerAccountId"=${accountId}::uuid
      AND (s.status IN ('ACTIVE','SUSPENDED','EXPIRED') OR (s.status='CANCELLED' AND (lifecycle.contracted OR EXISTS(
        SELECT 1 FROM "CommercialInvoice" i WHERE i."customerAccountId"=s."customerAccountId" AND i."subscriptionId"=s.id
          AND i."issuedAt" IS NOT NULL AND i.status IN ('ISSUED','VOIDED')))))
    ${filters.status==="ALL"?Prisma.empty:Prisma.sql`AND s.status=${filters.status}::"SubscriptionStatus"`}
    ${utcDateFilter(Prisma.sql`s."startsAt"`,filters)}`;
}

function contractRecordColumns(observedAt:Date){
  return Prisma.sql`s.id,pv.version AS "planVersion",lifecycle."activatedAt",${recordedContractTermsColumns},
    CASE WHEN s.status IN ('EXPIRED','CANCELLED') OR s."endsAt"<=${observedAt} THEN 'ENDED'
      WHEN s."startsAt">${observedAt} THEN 'FUTURE' ELSE 'CURRENT' END AS "termState"`;
}

/** Exact contract reads share the historical activation and tenant predicate. */
export async function readClientContractById(tx:Prisma.TransactionClient,accountId:string,subscriptionId:string,observedAt:Date){
  const [record]=await tx.$queryRaw<ClientContractRecord[]>(Prisma.sql`
    SELECT ${contractRecordColumns(observedAt)} ${contractScope(accountId,{status:"ALL",page:1})}
    AND s.id=${subscriptionId}::uuid LIMIT 1`);
  return record??null;
}

/** Resolve only the contract recorded on this customer's issued invoice.
 * Never substitute the current subscription or expose a pending proposal. */
export async function readClientInvoiceContract(tx:Prisma.TransactionClient,accountId:string,invoiceId:string){
  const [invoice]=await tx.$queryRaw<{subscriptionId:string|null;observedAt:Date}[]>(Prisma.sql`
    SELECT i."subscriptionId",CURRENT_TIMESTAMP AS "observedAt" FROM "CommercialInvoice" i
    WHERE i.id=${invoiceId}::uuid AND i."customerAccountId"=${accountId}::uuid
      AND i."issuedAt" IS NOT NULL AND i.status IN ('ISSUED','VOIDED') LIMIT 1`);
  return invoice?.subscriptionId?readClientContractById(tx,accountId,invoice.subscriptionId,invoice.observedAt):null;
}

export async function readClientContractHistory(tx:Prisma.TransactionClient,accountId:string,filters:ContractHistoryFilter,mode:"page"|"export"="page"){
  const [clock]=await tx.$queryRaw<{observedAt:Date}[]>`SELECT CURRENT_TIMESTAMP AS "observedAt"`;
  const scope=contractScope(accountId,filters);
  const [count]=await tx.$queryRaw<{total:number}[]>(Prisma.sql`SELECT count(*)::int AS total ${scope}`);
  const pageSize=mode==="export"?contractHistoryExportLimit:contractHistoryPageSize;
  const offset=mode==="page"?(filters.page-1)*pageSize:0;
  const rows=await tx.$queryRaw<ClientContractRecord[]>(Prisma.sql`
    SELECT ${contractRecordColumns(clock.observedAt)}
    ${scope}
    ORDER BY s."startsAt" DESC,s.id LIMIT ${pageSize} OFFSET ${offset}`);
  return {rows,total:count.total,page:filters.page,pageSize,hasMore:offset+rows.length<count.total,observedAt:clock.observedAt.toISOString()};
}

export function contractHistoryCsvRows(rows:readonly ClientContractRecord[],observedAt:string){
  return [["Contract ID","Recorded plan","Plan version","Recorded status","Term at observation","Starts (UTC)","Ends exclusive (UTC)",
    "Recorded activation (UTC)","Billing cadence","Currency","Last recorded base amount (cents)","Full-user seats","Limited-user seats","Sites","Storage GB","Recorded included module keys","Observed at (UTC)"],
    ...rows.map(r=>[r.id,r.planName,r.planVersion,r.status,r.termState,r.startsAt,r.endsAt,r.activatedAt,r.cadence,r.currency,
      r.baseAmountCents,r.includedFullUsers,r.includedLimitedUsers,r.includedSites,r.storageAllowanceGb,r.contractedModules.map(module=>module.key).join("; "),observedAt])];
}
