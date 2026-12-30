import { allowedSupervisorSources } from "@/lib/workspace/supervisor-work";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MyWorkCenter } from "@/components/my-work-center";
import { authenticateSession, AuthenticationRequiredError } from "@/lib/security/authenticated-request";

export const dynamic = "force-dynamic";
export default async function SupervisorWorkPage(){
  const token=(await cookies()).get("qms_session")?.value;
  const context=await authenticateSession(token,"LABORATORY").catch(error=>{
    if(error instanceof AuthenticationRequiredError)redirect("/login");
    throw error;
  });
  if(!allowedSupervisorSources(context).length)redirect("/my-work");
  return <main className="module-section-stack my-work-page">
    <nav aria-label="Workspace navigation" className="module-action-row"><Link href="/">Back to workspace</Link><Link href="/my-work">My work</Link><Link href="/help?context=review-queue">Help Center</Link></nav>
    <MyWorkCenter organizationId={context.organizationId} supervisor/>
  </main>;
}
