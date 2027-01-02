import {supportRequestIdInput} from "./support-request-notification";
import type {BillingTransactionReference} from "../platform/help-support-request";

export type SupportSubmissionFields={
  subject:string;description:string;category:string;priority:string;pageContext:string;browserFamily:string;
  billingInvoiceId?:string;billingTransaction?:BillingTransactionReference;
};
export function browserFamilyFromUserAgent(value:string){
  return /Edg\//.test(value)?"Edge":/Firefox\//.test(value)?"Firefox":/Chrome\//.test(value)?"Chrome":/Safari\//.test(value)?"Safari":"Other";
}
/** Capture immutable bytes once. An uncertain response must retry exactly this body. */
export function supportSubmissionBody(fields:SupportSubmissionFields,submissionKey:string){
  return JSON.stringify({submissionKey,...fields});
}
export type SupportSubmissionOutcome=
  |{kind:"confirmed";id:string}
  |{kind:"rejected";status:number;message:string}
  |{kind:"uncertain"};

export async function sendSupportSubmission(body:string,send:typeof fetch=fetch):Promise<SupportSubmissionOutcome>{
  try{
    const response=await send("/api/help/support-requests",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json"},body});
    const payload=await response.json().catch(()=>null);
    if(response.status>=400&&response.status<500&&response.status!==408){
      const message=typeof payload?.error==="string"?payload.error:"Support request could not be submitted.";
      return {kind:"rejected",status:response.status,message};
    }
    const id=supportRequestIdInput.safeParse(payload?.data?.id);
    return response.ok&&id.success?{kind:"confirmed",id:id.data}:{kind:"uncertain"};
  }catch{return {kind:"uncertain"};}
}
