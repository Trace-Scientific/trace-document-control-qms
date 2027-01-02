import { Prisma } from "@prisma/client";
import { z } from "zod";
import { utcDate } from "./utc-date-filter";
import { readClientContractById,type ClientContractRecord } from "./client-contract-history";
import { billingSchedule } from "../platform/billing-schedule";
import { priceInvoicePeriod,readInvoicePricingAmendments } from "../platform/invoice-billing-schedule";
import type { AmendmentPrice } from "./amendment-pricing";

export const scheduleFilters=z.object({
  window:z.enum(["ALL","CURRENT_FUTURE","ENDED"]).default("ALL"),
  invoices:z.enum(["ALL","WITH_HISTORY","WITHOUT_HISTORY"]).default("ALL"),
  start:utcDate.optional(),end:utcDate.optional(),
}).strict().refine(f=>!f.start||!f.end||f.start<=f.end);
export const schedulePageSize=25,schedulePageLimit=5;
export const schedulePageInput=scheduleFilters.safeExtend({page:z.coerce.number().int().min(1).max(schedulePageLimit).default(1)});
export type ScheduleFilter=z.infer<typeof schedulePageInput>;
type ScheduledPeriod=ReturnType<typeof billingSchedule>["periods"][number];
type IssuedInvoice={id:string;invoiceNumber:string;status:"ISSUED"|"VOIDED";periodStartsAt:Date;periodEndsAt:Date};
export type ScheduleInvoice={id:string;invoiceNumber:string;status:"ISSUED"|"VOIDED";startsAt:string;endsAt:string;coverage:"EXACT"|"OVERLAPS"};
export type ClientSchedulePeriod=Omit<ScheduledPeriod,"baseAmountCents">&{
  termState:"CURRENT"|"FUTURE"|"ENDED";calculatedBaseAmountCents:number|null;pricingStatus:"CALCULATED"|"REVIEW_REQUIRED";
  issuedInvoices:ScheduleInvoice[];
};
export type ClientScheduleResult={
  contract:{id:string;planName:string;planVersion:number;status:string;termState:ClientContractRecord["termState"];startsAt:string;endsAt:string|null;cadence:string|null};
  observedAt:string;complete:boolean;reason:string|null;rows:ClientSchedulePeriod[];total:number;periodCount:number;page:number;pageSize:number;hasMore:boolean;
};

export class ClientScheduleLimit extends Error {}

/** Mirror the existing schedule/pricing rules, but never include private draft
 * blockers, unissued invoices, approval reasons or invoice generation actions.
 * Historical rows describe a schedule derived from last recorded terms; the
 * issued invoice remains the authority for the actual amount and due date. */
export function customerSchedulePeriods(periods:readonly ScheduledPeriod[],cadence:string|null,amendments:readonly AmendmentPrice[],
  invoices:readonly IssuedInvoice[],observedAt:Date):ClientSchedulePeriod[]{
  const clock=observedAt.toISOString();
  return periods.map(period=>{
    const {baseAmountCents}=priceInvoicePeriod(period,cadence,amendments);
    return {startsAt:period.startsAt,endsAt:period.endsAt,scheduledAt:period.scheduledAt,currency:period.currency,
      termState:period.endsAt<=clock?"ENDED":period.startsAt>clock?"FUTURE":"CURRENT",
      calculatedBaseAmountCents:baseAmountCents,pricingStatus:baseAmountCents===null?"REVIEW_REQUIRED":"CALCULATED",
      issuedInvoices:invoices.filter(i=>i.periodStartsAt.toISOString()<period.endsAt&&i.periodEndsAt.toISOString()>period.startsAt).map(i=>{
        const startsAt=i.periodStartsAt.toISOString(),endsAt=i.periodEndsAt.toISOString();
        return {id:i.id,invoiceNumber:i.invoiceNumber,status:i.status,startsAt,endsAt,
          coverage:startsAt===period.startsAt&&endsAt===period.endsAt?"EXACT":"OVERLAPS"};
      })};
  });
}
export function filterSchedulePeriods(periods:readonly ClientSchedulePeriod[],filters:ScheduleFilter){
  return periods.filter(p=>(filters.window==="ALL"||(filters.window==="ENDED"?p.termState==="ENDED":p.termState!=="ENDED"))
    &&(filters.invoices==="ALL"||(filters.invoices==="WITH_HISTORY"?p.issuedInvoices.length>0:p.issuedInvoices.length===0))
    &&(!filters.start||p.startsAt.slice(0,10)>=filters.start)&&(!filters.end||p.startsAt.slice(0,10)<=filters.end));
}
export async function readClientContractSchedule(tx:Prisma.TransactionClient,accountId:string,subscriptionId:string,filters:ScheduleFilter,mode:"page"|"export"="page"):Promise<ClientScheduleResult|null>{
  const [clock]=await tx.$queryRaw<{observedAt:Date}[]>`SELECT CURRENT_TIMESTAMP AS "observedAt"`;
  const record=await readClientContractById(tx,accountId,subscriptionId,clock.observedAt);
  if(!record)return null;
  const observedAt=clock.observedAt.toISOString(),contract={id:record.id,planName:record.planName,planVersion:record.planVersion,status:record.status,
    termState:record.termState,startsAt:record.startsAt.toISOString(),endsAt:record.endsAt?.toISOString()??null,cadence:record.cadence};
  const schedule=billingSchedule({...record,startsAt:contract.startsAt,endsAt:contract.endsAt});
  let periods:ClientSchedulePeriod[]=[];
  if(schedule.periods.length){
    const first=schedule.periods[0],last=schedule.periods.at(-1)!;
    const [amendments,invoices]=await Promise.all([
      readInvoicePricingAmendments(tx,record.id),
      tx.$queryRaw<IssuedInvoice[]>`
        SELECT i.id,i."invoiceNumber"::text AS "invoiceNumber",i.status::text AS status,i."periodStartsAt",i."periodEndsAt"
        FROM "CommercialInvoice" i WHERE i."customerAccountId"=${accountId}::uuid AND i."subscriptionId"=${record.id}::uuid
          AND i."issuedAt" IS NOT NULL AND i.status IN ('ISSUED','VOIDED')
          AND i."periodStartsAt"<${last.endsAt}::timestamptz AND i."periodEndsAt">${first.startsAt}::timestamptz
        ORDER BY i."periodStartsAt",i."invoiceNumber",i.id LIMIT 10001`,
    ]);
    if(invoices.length>10000)throw new ClientScheduleLimit("Too many issued invoice records to display this schedule. Use financial history.");
    periods=customerSchedulePeriods(schedule.periods,record.cadence,amendments,invoices,clock.observedAt);
  }
  const matched=filterSchedulePeriods(periods,filters),offset=mode==="export"?0:(filters.page-1)*schedulePageSize;
  const rows=mode==="export"?matched:matched.slice(offset,offset+schedulePageSize);
  return {contract,observedAt,complete:schedule.complete,reason:schedule.reason,rows,total:matched.length,periodCount:periods.length,
    page:filters.page,pageSize:mode==="export"?120:schedulePageSize,hasMore:offset+rows.length<matched.length};
}
export function scheduleCsvRows(result:ClientScheduleResult){
  return [["Contract ID","Recorded plan","Plan version","Recorded contract status","Period start (UTC)","Period end exclusive (UTC)",
    "Scheduled date (UTC, not due date)","Period at observation","Currency","Calculated base amount (cents, not an invoice)",
    "Pricing status","Issued invoice history","Schedule complete","Observed at (UTC)"],
    ...result.rows.map(p=>[result.contract.id,result.contract.planName,result.contract.planVersion,result.contract.status,p.startsAt,p.endsAt,p.scheduledAt,p.termState,
      p.currency,p.calculatedBaseAmountCents,p.pricingStatus,p.issuedInvoices.map(i=>i.invoiceNumber+" ("+i.status+", "+i.coverage+")").join("; "),
      result.complete?"Yes":"No",result.observedAt])];
}
