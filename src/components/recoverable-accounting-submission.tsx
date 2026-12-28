"use client";
import { useRef,useState } from "react";
import { submitWorkspaceChange } from "@/lib/workspace-submission";

type Outcome=Awaited<ReturnType<typeof submitWorkspaceChange>>;
export type AccountingSubmissionInput=Record<string,unknown>;
/** Exact original body retained in the mounted editor. A rejected retry does
 * not prove the initial request failed; only a confirmed save clears it. */
export function retainedAccountingSubmission(previous:AccountingSubmissionInput|null,input:AccountingSubmissionInput,outcome:Outcome){
  return outcome.status==="saved"?null:outcome.status==="unconfirmed"?input:previous;
}
export function useRecoverableAccountingSubmission(path:string,fallback:string){
  const [pending,setPending]=useState<AccountingSubmissionInput|null>(null),[busy,setBusy]=useState(false);
  const inFlight=useRef(false);
  async function run(input:AccountingSubmissionInput,retry=false):Promise<Outcome|null>{
    if(inFlight.current||retry&&input!==pending||!retry&&pending)return null;
    inFlight.current=true;setBusy(true);
    try{
      const result=await submitWorkspaceChange(path,input,fallback);
      setPending(retainedAccountingSubmission(pending,input,result));
      return result;
    }finally{inFlight.current=false;setBusy(false);}
  }
  return {pending,busy,run,clear:()=>{if(!inFlight.current)setPending(null);}};
}
export function AccountingSubmissionRecovery({busy,disabled,onRetry,onClear}:{busy:boolean;disabled:boolean;onRetry:()=>void;onClear:()=>void}){
  return <section aria-label="Unconfirmed accounting submission">
    <p>The previous save could not be confirmed. Review refreshed history and retry the same submission. Clearing this local recovery control does not establish whether the original request succeeded.</p>
    <button type="button" disabled={busy||disabled} onClick={onRetry}>Retry same submission</button>
    <button type="button" disabled={busy} onClick={onClear}>Clear local retry control</button>
  </section>;
}
