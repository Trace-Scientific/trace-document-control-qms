import {z} from "zod";
export const transitionInput=z.object({action:z.enum(["SUBMIT","RETURN","APPROVE","CANCEL"]),expectedLockVersion:z.number().int().nonnegative(),reason:z.string().trim().min(1).max(2000)}).strict();
export type QaAction=z.infer<typeof transitionInput>["action"];
export function nextQaStatus(status:string,action:QaAction):string|null{
 if(status==="DRAFT"&&action==="SUBMIT")return "IN_REVIEW";
 if(status==="IN_REVIEW"&&action==="RETURN")return "DRAFT";
 if(status==="IN_REVIEW"&&action==="APPROVE")return "APPROVED";
 if((status==="DRAFT"||status==="IN_REVIEW")&&action==="CANCEL")return "CANCELLED";
 return null;
}
export function qaTransitionPermission(action:QaAction):"qa.manage"|"qa.approve"{
 return action==="APPROVE"||action==="RETURN"?"qa.approve":"qa.manage";
}
