export type AccountingArea="reconciliation"|"exceptions"|"statements"|"closeout";
export type AccountingFollowup=Exclude<AccountingArea,"closeout">;
export function closeoutFollowupAreas(blockers:readonly {code:string}[]):AccountingFollowup[]{
  const areas=new Set<AccountingFollowup>();
  for(const {code} of blockers){
    if(["CUSTOMER_MAPPING_MISSING","LOCAL_ACCOUNTING_MAPPING_FLAGS","LOCAL_RECONCILIATION_FOLLOWUP_OUTSTANDING","CUSTOMER_OR_INVOICE_EXPORT_UNSETTLED"].includes(code))areas.add("reconciliation");
    if(["ACCOUNTING_CASE_FOLLOWUP_OUTSTANDING","STATEMENT_REVIEW_FOLLOWUP_OUTSTANDING","LATEST_STATEMENT_EXCEPTIONS"].includes(code))areas.add("exceptions");
    if(["COMPLETE_STATEMENT_REQUIRED","LATEST_STATEMENT_NOT_COMPLETE","STATEMENT_PREDATES_PERIOD_END","STATEMENT_FRESHNESS_UNAVAILABLE","STATEMENT_MAPPING_EVIDENCE_STALE"].includes(code))areas.add("statements");
  }
  return [...areas];
}

export function selectAccountingSandbox(previous:string,connections:readonly {id:string}[]):string{
  return connections.some(row=>row.id===previous)?previous:connections.length===1?connections[0].id:"";
}
