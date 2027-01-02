import { allowedSupervisorSources } from "@/lib/workspace/supervisor-work";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MyWorkCenter } from "@/components/my-work-center";
import { authenticateSession, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";
export default async function MyWorkPage(){
  const token=(await cookies()).get("qms_session")?.value;
  const context=await authenticateSession(token,"LABORATORY").catch(error=>{
    if(error instanceof AuthenticationRequiredError)redirect("/login");
    throw error;
  });
  return <main className="module-section-stack my-work-page">
    <nav aria-label="Workspace navigation" className="module-action-row"><Link href="/">Back to workspace</Link>{allowedSupervisorSources(context).length>0&&<Link href="/supervisor-work">Supervisor work</Link>}<Link href="/help?context=review-queue">Help Center</Link></nav>
    <MyWorkCenter organizationId={context.organizationId}/>
  </main>;
}
