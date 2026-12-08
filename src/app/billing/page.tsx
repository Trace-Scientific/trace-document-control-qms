import { ClientBillingCenter } from "@/components/client-billing-center";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
export const dynamic="force-dynamic";
export default async function BillingPage(){if(!(await cookies()).get("qms_session")?.value)redirect("/login");return <main><nav className="client-billing-navigation" aria-label="Return to QMS"><a href="/">Return to QMS dashboard</a></nav><ClientBillingCenter/></main>;}
