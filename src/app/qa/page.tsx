import Link from "next/link";
import {cookies} from "next/headers";
import {redirect} from "next/navigation";
import {QaPlanWorkspace} from "@/components/qa-plan-workspace";
export const dynamic="force-dynamic";
export default async function QaPage(){
 if(!(await cookies()).get("qms_session")?.value)redirect("/login");
 return <main><nav className="client-billing-navigation" aria-label="Return to QMS"><Link href="/">Return to QMS dashboard</Link></nav><QaPlanWorkspace/></main>;
}
