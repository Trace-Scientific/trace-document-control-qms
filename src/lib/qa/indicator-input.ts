import {z} from "zod";
const threshold=z.number().finite().min(0).max(999999999999);
export const qaIndicatorInput=z.object({
 indicatorNumber:z.string().trim().min(1).max(100),
 title:z.string().trim().min(1).max(300),
 description:z.string().trim().min(1).max(4000),
 phase:z.enum(["PRE_ANALYTICAL","ANALYTICAL","POST_ANALYTICAL","SYSTEM"]),
 ownerUserId:z.string().uuid(),
 frequency:z.enum(["WEEKLY","MONTHLY","QUARTERLY","ANNUAL"]),
 measurementType:z.enum(["COUNT","PERCENT","DURATION_MINUTES"]),
 numeratorDefinition:z.string().trim().min(1).max(2000),
 denominatorDefinition:z.string().trim().min(1).max(2000).nullable(),
 direction:z.enum(["LOWER_IS_BETTER","HIGHER_IS_BETTER"]),
 target:threshold,warningThreshold:threshold,
 expectedLockVersion:z.number().int().nonnegative()
}).strict().superRefine((v,ctx)=>{
 if(v.measurementType==="PERCENT"?(v.denominatorDefinition===null||v.target>100||v.warningThreshold>100):v.denominatorDefinition!==null)ctx.addIssue({code:z.ZodIssueCode.custom,path:["denominatorDefinition"],message:"Invalid measurement definition or percentage threshold"});
 if(v.direction==="LOWER_IS_BETTER"?v.warningThreshold<v.target:v.warningThreshold>v.target)ctx.addIssue({code:z.ZodIssueCode.custom,path:["warningThreshold"],message:"Warning threshold must be on the unfavorable side of target"});
});
export function classifyIndicator(value:number,target:number,warning:number,direction:"LOWER_IS_BETTER"|"HIGHER_IS_BETTER"){
 if(![value,target,warning].every(n=>Number.isFinite(n)&&n>=0)||(direction==="LOWER_IS_BETTER"?warning<target:warning>target))return "INVALID";
 if(direction==="LOWER_IS_BETTER")return value<=target?"MEETS_TARGET":value<=warning?"WARNING":"OUTSIDE_LIMIT";
 return value>=target?"MEETS_TARGET":value>=warning?"WARNING":"OUTSIDE_LIMIT";
}
