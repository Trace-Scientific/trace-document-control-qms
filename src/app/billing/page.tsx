import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { z } from "zod";
import { ClientBillingCenter } from "@/components/client-billing-center";
import { ClientBillingAccessDenied, getClientBillingPermissions, type ClientBillingPermission } from "@/lib/billing/client-authorization";
import { getSandboxWorkbenchAccess, workbenchPolicy } from "@/lib/billing/stripe-sandbox-workbench";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";

export default async function BillingPage({ searchParams }: {
  searchParams: Promise<{ invoice?: string | string[] }>;
}) {
  const token = (await cookies()).get("qms_session")?.value;
  if (!token) redirect("/login");
  const request = new NextRequest("http://localhost/billing");
  request.cookies.set("qms_session", token);
  const permissions: readonly ClientBillingPermission[] = await getClientBillingPermissions(request).catch(error => {
    if (error instanceof AuthenticationRequiredError) redirect("/login");
    if (error instanceof ClientBillingAccessDenied) return [];
    throw error;
  });
  const { invoice } = await searchParams;
  const linkedInvoice = z.string().uuid().safeParse(invoice);
  const canReadInvoices = permissions.includes("billing.read");
  const sandboxAccess=canReadInvoices&&permissions.includes("billing.payment.manage")&&workbenchPolicy()
    ?await getSandboxWorkbenchAccess(request).catch(error=>{
      if(error instanceof ClientBillingAccessDenied)return null;
      if(error instanceof AuthenticationRequiredError)redirect("/login");
      // Optional workbench must never block loading the ordinary Billing Center.
      return null;
    }):null;
  return <main>
    <nav className="client-billing-navigation" aria-label="Return to QMS"><Link href="/">Return to QMS dashboard</Link>{sandboxAccess&&<Link href={linkedInvoice.success?"/billing/sandbox?invoice="+linkedInvoice.data:"/billing/sandbox"}>Sandbox payment workbench</Link>}</nav>
    {invoice !== undefined && !linkedInvoice.success && canReadInvoices &&
      <p role="alert">This invoice link is invalid.</p>}
    <ClientBillingCenter permissions={permissions} linkedInvoiceId={canReadInvoices ? linkedInvoice.data?.toLowerCase() : undefined} />
  </main>;
}
