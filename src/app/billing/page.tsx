import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { ClientBillingCenter } from "@/components/client-billing-center";
import { ClientBillingAccessDenied, getClientBillingPermissions } from "@/lib/billing/client-authorization";
import { AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const token = (await cookies()).get("qms_session")?.value;
  if (!token) redirect("/login");
  const request = new NextRequest("http://localhost/billing");
  request.cookies.set("qms_session", token);
  const permissions = await getClientBillingPermissions(request).catch(error => {
    if (error instanceof AuthenticationRequiredError) redirect("/login");
    if (error instanceof ClientBillingAccessDenied) return [];
    throw error;
  });
  return <main>
    <nav className="client-billing-navigation" aria-label="Return to QMS"><Link href="/">Return to QMS dashboard</Link></nav>
    <ClientBillingCenter permissions={permissions} />
  </main>;
}
