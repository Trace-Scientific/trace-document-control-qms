import {z} from "zod";
import {riskDispositions} from "./risk-register";
export const riskRegisterViews=["CURRENT","HIGH","OVERDUE","DUE_SOON","RETIRED","ALL"] as const;
export const riskRegisterPageSize=50,riskRegisterMaxPage=100000,riskRegisterExportLimit=10000;
export const riskRegisterFilters=z.object({
  view:z.enum(riskRegisterViews).default("CURRENT"),owner:z.enum(["ALL","MINE"]).default("ALL"),
  search:z.string().trim().max(200).default(""),
}).strict();
export const riskRegisterPageInput=riskRegisterFilters.extend({page:z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().max(riskRegisterMaxPage)).default(1)});
export const riskRegisterExportInput=riskRegisterFilters.extend({operation:z.literal("EXPORT"),reason:z.string().trim().min(1).max(500)});
export type RiskRegisterFilters=z.infer<typeof riskRegisterFilters>;
export type RiskRegisterFilter=RiskRegisterFilters&{page:number};
export type RiskRegisterView=RiskRegisterFilters["view"];
export const initialRiskFilter:RiskRegisterFilter={view:"CURRENT",owner:"ALL",search:"",page:1};
export function riskRegisterQuery(f:RiskRegisterFilter){return new URLSearchParams({view:f.view,owner:f.owner,search:f.search,page:String(f.page)}).toString();}
export function riskPageCount(total:number){return Math.max(1,Math.min(riskRegisterMaxPage,Math.ceil(total/riskRegisterPageSize)));}
const count=z.number().int().nonnegative();
const countsSchema=z.object({all:count,current:count,high:count,overdue:count,dueSoon:count,retired:count}).strict();
export type RiskRegisterCounts=z.infer<typeof countsSchema>;
export function riskViewCount(counts:RiskRegisterCounts,view:RiskRegisterView){return counts[{CURRENT:"current",HIGH:"high",OVERDUE:"overdue",DUE_SOON:"dueSoon",RETIRED:"retired",ALL:"all"}[view] as keyof RiskRegisterCounts];}
export function riskDueSoonEnd(asOf:string){return new Date(Date.parse(asOf+"T00:00:00Z")+30*86400000).toISOString().slice(0,10);}
const assessment=z.object({revision:z.number().int().positive(),disposition:z.enum(riskDispositions),likelihood:z.number().int().min(1).max(5),
  impact:z.number().int().min(1).max(5),score:z.number().int().min(1).max(25),ownerUserId:z.uuid(),ownerName:z.string(),
  reviewDueAt:z.iso.date(),recordedAt:z.iso.datetime({offset:true})}).strict();
const followUp=z.object({eventId:z.uuid(),eventNumber:z.string(),status:z.enum(["OPEN","INVESTIGATING","ACTION_REQUIRED","VERIFICATION","CLOSED"]),severity:z.enum(["LOW","MEDIUM","HIGH","CRITICAL"]),
  totalActions:count,openActions:count,awaitingEffectiveness:count,signedClosed:z.boolean()}).strict();
const rowSchema=z.object({id:z.uuid(),riskNumber:z.string(),title:z.string(),process:z.string(),assessment,qualityFollowUp:followUp.nullable()}).strict();
export type RiskRegisterRow=z.infer<typeof rowSchema>;
const observation=z.object({rows:z.array(rowSchema),counts:countsSchema,total:count,page:z.number().int().positive(),pageSize:z.literal(riskRegisterPageSize),
  filters:riskRegisterFilters,asOf:z.iso.date(),observedAt:z.iso.datetime(),canManage:z.boolean(),ownerUserId:z.uuid().nullable()}).strict();
export type RiskRegisterPage=z.infer<typeof observation>;
export const riskEditorOptions=z.object({canManage:z.boolean(),owners:z.array(z.object({id:z.uuid(),name:z.string()}).strict())}).strict().refine(v=>(v.canManage||v.owners.length===0)&&new Set(v.owners.map(o=>o.id)).size===v.owners.length);
export type RiskEditorOptions=z.infer<typeof riskEditorOptions>;
export function matchesRiskView(r:RiskRegisterRow,view:RiskRegisterView,asOf:string){
  const a=r.assessment,current=a.disposition!=="RETIRED";
  return view==="ALL"||(view==="RETIRED"?!current:current&&(view==="CURRENT"||(view==="HIGH"&&a.score>=10)||
    (view==="OVERDUE"&&a.reviewDueAt<asOf)||(view==="DUE_SOON"&&a.reviewDueAt>=asOf&&a.reviewDueAt<=riskDueSoonEnd(asOf))));
}
export function verifyRiskRegisterPage(value:unknown,filter:RiskRegisterFilter):RiskRegisterPage{
  const parsed=observation.safeParse(value),fail=()=>{throw Error("Risk register response does not match the applied filters. Refresh to retry.");};
  if(!parsed.success)return fail();const v=parsed.data,c=v.counts,offset=(filter.page-1)*riskRegisterPageSize;
  if(v.page!==filter.page||riskRegisterQuery({...v.filters,page:v.page})!==riskRegisterQuery(filter)||
    v.asOf!==v.observedAt.slice(0,10)||v.total!==riskViewCount(c,filter.view)||c.all!==c.current+c.retired||
    c.high>c.current||c.overdue+c.dueSoon>c.current||v.rows.length!==Math.max(0,Math.min(v.pageSize,v.total-offset))||
    (filter.owner==="MINE")!==Boolean(v.ownerUserId)||new Set(v.rows.map(r=>r.id)).size!==v.rows.length)return fail();
  const terms=filter.search.toLowerCase().split(/\s+/).filter(Boolean);
  if(v.rows.some(r=>!matchesRiskView(r,filter.view,v.asOf)||r.assessment.score!==r.assessment.likelihood*r.assessment.impact||
    (v.ownerUserId&&r.assessment.ownerUserId!==v.ownerUserId)||
    !terms.every(term=>[r.riskNumber,r.title,r.process,r.assessment.ownerName].join(" ").toLowerCase().includes(term))))return fail();
  for(let i=1;i<v.rows.length;i++){
    const previous=v.rows[i-1],next=v.rows[i],a=previous.assessment,b=next.assessment;
    const order=Number(a.disposition==="RETIRED")-Number(b.disposition==="RETIRED")||b.score-a.score||
      (a.reviewDueAt<b.reviewDueAt?-1:a.reviewDueAt>b.reviewDueAt?1:0)||(previous.id<next.id?-1:1);
    if(order>0)return fail();
  }
  return v;
}
