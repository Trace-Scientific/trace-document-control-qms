import Link from "next/link";
import {paymentUuid} from "@/lib/billing/hosted-payment-connection";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { getSandboxWorkbenchAccess } from "@/lib/billing/stripe-sandbox-workbench";
import { ClientBillingAccessDenied } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { SandboxPaymentWorkbench } from "@/components/sandbox-payment-workbench";

export const dynamic="force-dynamic";
export default async function SandboxBillingPage({searchParams}: {searchParams?:Promise<{invoice?:string|string[];view?:string|string[]}>}={}){
  const token=(await cookies()).get("qms_session")?.value;
  if(!token)redirect("/login");
  const request=new NextRequest("http://localhost/billing/sandbox");
  request.cookies.set("qms_session",token);
  const access=await getSandboxWorkbenchAccess(request).catch(error=>{
    if(error instanceof AuthenticationRequiredError)redirect("/login");
    if(error instanceof ClientBillingAccessDenied)return null;
    throw error;
  });
  const params=await searchParams,invoice=paymentUuid.safeParse(params?.invoice);
  return <main>
    <nav className="client-billing-navigation" aria-label="Return to billing"><Link href="/billing">Return to Billing &amp; subscription</Link></nav>
    {access?<>{params?.invoice!==undefined&&!invoice.success&&<p role="alert">Invalid invoice link. Showing all authorized records.</p>}<SandboxPaymentWorkbench initialInvoiceId={invoice.data} initialAutopay={params?.view==="autopay"}/></>:<section className="client-billing-center"><h1>Sandbox payment workbench</h1><p role="alert">Sandbox workbench is unavailable for this account.</p></section>}
  </main>;
}
