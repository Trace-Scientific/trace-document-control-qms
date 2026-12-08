import {z} from "zod";
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;},"Invalid calendar date");
export const qaPlanInput=z.object({planNumber:z.string().trim().min(1).max(100),title:z.string().trim().min(1).max(300),periodStart:day,periodEnd:day,ownerUserId:z.string().uuid()}).strict().refine(v=>v.periodStart<=v.periodEnd,"Invalid plan period");
export const qaObjectiveInput=z.object({title:z.string().trim().min(1).max(300),description:z.string().trim().min(1).max(4000),phase:z.enum(["PRE_ANALYTICAL","ANALYTICAL","POST_ANALYTICAL","SYSTEM"]),ownerUserId:z.string().uuid(),reviewDueOn:day,expectedLockVersion:z.number().int().nonnegative()}).strict();
