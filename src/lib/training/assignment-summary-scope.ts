import {z} from "zod";

const count=z.number().int().nonnegative();
const counts=z.object({completed:count,open:count,overdue:count,dueSoon:count,unscheduled:count,scheduled:count}).strict();
const bucket=counts.extend({id:z.uuid()});
const summarySchema=z.object({
  counts,byCourse:z.array(bucket),byEmployee:z.array(bucket),awaitingVerification:count.nullable(),
  employeeNamesVisible:z.boolean(),verificationVisible:z.boolean(),observedAt:z.iso.datetime(),asOf:z.iso.date(),
}).strict();
export type AssignmentCounts=z.infer<typeof counts>;
export type AssignmentSummary=z.infer<typeof summarySchema>;
export const emptyAssignmentCounts:AssignmentCounts={completed:0,open:0,overdue:0,dueSoon:0,unscheduled:0,scheduled:0};
const keys=Object.keys(emptyAssignmentCounts) as (keyof AssignmentCounts)[];
function validCounts(c:AssignmentCounts){return c.open===c.overdue+c.dueSoon+c.unscheduled+c.scheduled;}
function reconciles(buckets:AssignmentSummary["byCourse"],total:AssignmentCounts){
  return new Set(buckets.map(b=>b.id)).size===buckets.length&&buckets.every(validCounts)&&keys.every(k=>buckets.reduce((s,b)=>s+b[k],0)===total[k]);
}
export function verifyAssignmentSummary(value:unknown,canManage:boolean):AssignmentSummary{
  const parsed=summarySchema.safeParse(value);
  const fail=()=>{throw Error("Training summary is inconsistent or unavailable. Refresh to retry.");};
  if(!parsed.success)return fail();
  const s=parsed.data;
  if(s.asOf!==s.observedAt.slice(0,10)||!validCounts(s.counts)||!reconciles(s.byCourse,s.counts)||
    (s.employeeNamesVisible?!reconciles(s.byEmployee,s.counts):s.byEmployee.length!==0)||
    (!canManage&&s.verificationVisible)||(s.verificationVisible?(s.awaitingVerification===null||s.awaitingVerification>s.counts.open):s.awaitingVerification!==null))return fail();
  return s;
}
