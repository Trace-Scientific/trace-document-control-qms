import {z} from "zod";
import {clientAgingBuckets} from "./client-aging-buckets";

const utcDate=z.iso.date().refine(value=>!value.startsWith("0000"));

export const historyExportInput = z.object({
 invoiceId: z.uuid().transform(value=>value.toLowerCase()).optional(),
 subscriptionId: z.uuid().transform(value=>value.toLowerCase()).optional(),
 kind: z.enum(["INVOICES", "PAYMENTS", "CREDITS"]).default("INVOICES"),
 number: z.string().regex(/^[0-9]{1,19}$/).optional(),
 status: z.enum(["OPEN", "PARTIAL", "PAID", "CREDITED", "SETTLED", "NO_BALANCE", "VOIDED", "OVERDUE", "OUTSTANDING", "RECORDED", "REVERSED"]).optional(),
 currency: z.string().regex(/^[A-Z]{3}$/).optional(),
 agingBucket: z.enum(clientAgingBuckets.map(bucket => bucket.key)).optional(),
 start: utcDate.optional(),
 end: utcDate.optional(),
 dueStart: utcDate.optional(),
 dueEnd: utcDate.optional(),
 sort: z.literal("DUE_ASC").optional(),
}).strict()
 .refine(v => {
   const activityStatus = v.status === "RECORDED" || v.status === "REVERSED";
   return v.kind === "INVOICES" ? !activityStatus : !v.agingBucket && !v.dueStart && !v.dueEnd && !v.sort && (!v.status || activityStatus);
 }, { message: "A status, due date, aging filter, or sort is unavailable for this transaction type" })
 .refine(v => !v.start || !v.end || v.start <= v.end, { message: "End date must be on or after start date" })
 .refine(v => !v.dueStart || !v.dueEnd || v.dueStart <= v.dueEnd, { message: "Due end date must be on or after due start date" });

export const historyInput = historyExportInput.safeExtend({
 page: z.union([z.number().int(),z.string().regex(/^[1-9][0-9]*$/).transform(Number)]).pipe(z.number().int().min(1).max(10000)).default(1),
});

export const historyPageSize = 50;
export const historyExportLimit = 10_000;

export type ClientHistoryFilters=z.infer<typeof historyExportInput>;
export type HistoryFormat="details"|"totals";
const filterKeys=["kind","invoiceId","subscriptionId","number","status","currency","agingBucket","start","end","dueStart","dueEnd","sort"] as const;
/** Scope receipt binds normalized filter semantics and export format, not a page or a previous ledger snapshot. */
export function canonicalHistoryScope(filters:ClientHistoryFilters){
 const parsed=historyExportInput.parse(filters);
 return new URLSearchParams(filterKeys.flatMap(key=>parsed[key]===undefined?[]:[[key,parsed[key]!] as [string,string]])).toString();
}
export function historyExportScope(filters:ClientHistoryFilters,format:HistoryFormat){
 return canonicalHistoryScope(filters)+"&format="+format;
}
export function parseHistoryScope(query:string){
 const params=new URLSearchParams(query);
 if(new Set(params.keys()).size!==params.size)throw Error("Duplicate history filters");
 return historyExportInput.parse(Object.fromEntries(params));
}
export const historyCsvFilename=(kind:ClientHistoryFilters["kind"],format:HistoryFormat)=>`trace-qms-billing-${kind.toLowerCase()}${format==="totals"?"-totals":""}.csv`;
