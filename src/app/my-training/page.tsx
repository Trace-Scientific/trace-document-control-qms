import { z } from "zod";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MyTrainingWorkspace } from "@/components/my-training-workspace";
import { db } from "@/lib/db";
import { hashOpaqueToken } from "@/lib/security/crypto";
import { validateSession } from "@/lib/security/session";
import { resolveCustomerEntitlement } from "@/lib/platform/subscriptions";

export const dynamic = "force-dynamic";

export default async function MyTrainingPage({searchParams}: {searchParams:Promise<{assignment?:string|string[]}>}) {
  const token = (await cookies()).get("qms_session")?.value;
  if (!token) redirect("/login");
  const session = await db.session.findUnique({
    where: { tokenHash: hashOpaqueToken(token) },
    include: { user: true },
  });
  if (!session || session.scope !== "LABORATORY" || !validateSession(token, session).valid || session.user.status !== "ACTIVE") redirect("/login");
  const linked = await db.$queryRaw<Array<{id:string}>>`
    SELECT "id" FROM "CustomerAccount" WHERE "organizationId" = ${session.organizationId}::uuid LIMIT 1
  `;
  if (linked.length && !(await resolveCustomerEntitlement(session.organizationId, "training", new Date())).entitled) redirect("/");
  const assignmentId=z.uuid().safeParse((await searchParams).assignment).data;
  return <main className="module-section-stack">
    <nav aria-label="Workspace navigation" className="module-action-row"><Link href="/">Back to workspace</Link><Link href="/my-work">My work center</Link></nav>
    <MyTrainingWorkspace key={assignmentId??"all"} primaryHeading initialAssignmentId={assignmentId} />
  </main>;
}
