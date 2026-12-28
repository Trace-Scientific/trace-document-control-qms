import type { CaseDetail,CaseMutation } from "./quickbooks-exception-cases";

// Choose a useful form, never submit or change the responsible owner.
export function preferredAccountingCaseAction(detail:Pick<CaseDetail,"latest"|"owner"|"asOf"|"actorIdentityId"|"actorMembershipId">,
  intent?:"REASSIGN"|"ESCALATE"|"FOLLOW_UP"):CaseMutation["action"]{
  const latest=detail.latest;
  if(!latest)return "ASSIGN";
  if(latest.state==="ACKNOWLEDGED")return "REOPEN";
  if(detail.owner?.eligible===false||intent==="REASSIGN")return "REASSIGN";
  if(intent==="ESCALATE"&&latest.dueAt!==null&&new Date(latest.dueAt)<=new Date(detail.asOf))return "ESCALATE";
  if(latest.ownerIdentityId===detail.actorIdentityId&&latest.ownerMembershipId===detail.actorMembershipId)return "FOLLOW_UP";
  return "REASSIGN";
}
