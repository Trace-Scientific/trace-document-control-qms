import {z} from "zod";
export const sandboxNoticeKind=z.enum(["UPCOMING","DUE","FAILED","SUCCESS","CANCELLED"]);
export type SandboxNoticeKind=z.infer<typeof sandboxNoticeKind>;
/** Classify a current rehearsal preview. No delivery or recipient resolution. */
export function classifySandboxAutopayNotice(input:{dueAt:Date;now:Date;invoiceCurrent:boolean;mandateCurrent:boolean;outcome:"SIMULATED_SUCCESS"|"FAILED_MANUAL_FALLBACK"|"CANCELLED"|null}):SandboxNoticeKind|null{
  if(input.outcome==="CANCELLED")return "CANCELLED";
  if(!input.invoiceCurrent)return null;
  if(input.outcome==="FAILED_MANUAL_FALLBACK")return "FAILED";
  if(input.outcome==="SIMULATED_SUCCESS")return "SUCCESS";
  if(!input.mandateCurrent)return null;
  const millis=input.dueAt.getTime()-input.now.getTime();
  return !Number.isFinite(millis)?null:millis<=0?"DUE":millis<=7*24*3600000?"UPCOMING":null;
}
export function sandboxNoticeText(kind:SandboxNoticeKind,invoiceNumber:string,amountCents:number,dueAt:Date){
  const invoice=invoiceNumber.replace(/[\x00-\x1f\x7f]/g," ").slice(0,200);
  const amount=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(amountCents/100);
  const message:Record<SandboxNoticeKind,string>={
    UPCOMING:"The synthetic rehearsal is scheduled for the invoice due date.",
    DUE:"The invoice is due for a synthetic autopay rehearsal.",
    FAILED:"The synthetic rehearsal failed. Review the current invoice and established manual payment instructions; no automatic retry was initiated.",
    SUCCESS:"The synthetic rehearsal recorded simulated success. This is not a payment receipt and the commercial balance is unchanged.",
    CANCELLED:"The synthetic rehearsal was cancelled. Review the current invoice for any actual payment arrangements."
  };
  return "SANDBOX PREVIEW — NOT SENT / NO CHARGE\nInvoice "+invoice+" · Scheduled amount "+amount+" · Due UTC "+dueAt.toISOString()+"\n"+message[kind];
}
