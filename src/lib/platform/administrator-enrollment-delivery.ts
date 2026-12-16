import { createResendTransport } from "../security/resend-transport";
import { isAdministratorEnrollmentToken } from "./administrator-enrollment-token";

export function configuredEnrollmentDelivery(env:Readonly<Record<string,string|undefined>>){
  if(env.ADMINISTRATOR_ENROLLMENT_ENABLED!=="true"||env.RECOVERY_INGRESS_VERIFIED!=="true"||!env.ADMINISTRATOR_ENROLLMENT_PUBLIC_ORIGIN||!env.RESEND_API_KEY||!env.ADMINISTRATOR_ENROLLMENT_EMAIL_FROM||(env.ADMINISTRATOR_ENROLLMENT_RATE_SECRET??"").length<32)return null;
  const allowed=(env.ADMINISTRATOR_ENROLLMENT_ALLOWED_RECIPIENTS??"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
  if(!allowed.length)return null;
  const origin=new URL(env.ADMINISTRATOR_ENROLLMENT_PUBLIC_ORIGIN);
  if(origin.protocol!=="https:"||origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash)return null;
  const transport=createResendTransport({apiKey:env.RESEND_API_KEY,from:env.ADMINISTRATOR_ENROLLMENT_EMAIL_FROM,allowedRecipients:allowed});
  const permits=(email:string)=>allowed.includes(email.trim().toLowerCase());
  return {permits,async send(message:{email:string;token:string;expiresAt:Date}){
    if(!permits(message.email)||!isAdministratorEnrollmentToken(message.token)||!Number.isFinite(message.expiresAt.getTime())||message.expiresAt.getTime()<=Date.now())throw new Error("Invitation delivery not permitted");
    const link=new URL("/login/administrator-enrollment",origin);
    link.hash=new URLSearchParams({token:message.token}).toString();
    await transport.send({to:message.email,subject:"Trace QMS administrator enrollment",text:["You have been invited to establish your Trace QMS laboratory administrator account.","Choose your password using this single-use link:",link.toString(),"Expires: "+message.expiresAt.toISOString(),"Your laboratory must be activated before you can sign in.","Do not forward or share this link. If you were not expecting this invitation, contact Trace QMS."].join("\n\n")});
  }};
}
