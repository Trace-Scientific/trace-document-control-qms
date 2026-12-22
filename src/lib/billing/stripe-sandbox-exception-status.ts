// The caller supplies the database clock and current evidence revision only.
// No provider/ledger modification, scheduled message or automatic resolution.
export function financialExceptionStatus(status:"HELD"|"MATCHED",dueAt:Date|null,now:Date){
  if(status==="MATCHED")return "NOT_REQUIRED" as const;
  if(!dueAt)return "UNASSIGNED" as const;
  return dueAt.getTime()<=now.getTime()?"OVERDUE" as const:"ASSIGNED" as const;
}
