import { z } from "zod";

const assignmentTemplate="DOCUMENT_PERIODIC_REVIEW_ASSIGNED";
const reminderTemplates=new Set(["DOCUMENT_REVIEW_DUE_SOON","DOCUMENT_REVIEW_OVERDUE"]);

/** Existing notifications can route to the exact review without minting any
 * reminder, changing read state, or inferring the recipient's ownership. */
export function periodicReviewNotificationTarget(templateKey:string,payload:unknown,capabilities:{
  personal:boolean;organization:boolean;
}):{taskId:string;section:"mine"|"periodic"}|null {
  if(!payload||typeof payload!=="object"||!("reviewTaskId" in payload)) return null;
  const taskId=z.uuid().safeParse(payload.reviewTaskId).data;
  if(!taskId) return null;
  if(templateKey===assignmentTemplate) return capabilities.personal?{taskId,section:"mine"}:null;
  if(!reminderTemplates.has(templateKey)) return null;
  if(capabilities.organization) return {taskId,section:"periodic"};
  return capabilities.personal?{taskId,section:"mine"}:null;
}
