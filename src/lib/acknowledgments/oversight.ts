import { db } from "@/lib/db";
import { allowedSupervisorSources } from "@/lib/workspace/supervisor-work";
import type { AuthorizationContext } from "@/lib/security/authorization";

export type AcknowledgmentOversightRecord = {
  assignmentId: string;
  documentVersionId: string;
  documentNumber: string;
  title: string;
  revisionLabel: string;
  recipient: string;
  dueAt: string | null;
  assignedAt: string;
};

/** Read only the exact current assignment. The personal content/signature
 * endpoint remains separate and continues to require recipient identity. */
export async function readAcknowledgmentOversight(
  context: AuthorizationContext, assignmentId: string,
): Promise<AcknowledgmentOversightRecord | null> {
  if (!allowedSupervisorSources(context).includes("ACKNOWLEDGMENT")) throw new Error("Access denied");
  const [row] = await db.$queryRaw<(Omit<AcknowledgmentOversightRecord, "dueAt" | "assignedAt"> & {dueAt: Date | null; assignedAt: Date})[]> `
    SELECT a.id AS "assignmentId", v.id AS "documentVersionId", d."documentNumber", d.title, v."revisionLabel",
      COALESCE(NULLIF(trim(concat_ws(' ',u."firstName",u."lastName")),''),'Unavailable recipient') AS recipient,
      a."dueAt", a."assignedAt"
    FROM "AcknowledgmentAssignment" a
    JOIN "Document" d ON d."organizationId"=a."organizationId" AND d.id=a."documentId"
    JOIN "DocumentVersion" v ON v."organizationId"=a."organizationId" AND v.id=a."documentVersionId" AND v."documentId"=d.id
    LEFT JOIN "User" u ON u."organizationId"=a."organizationId" AND u.id=a."assignedToUserId"
    WHERE a."organizationId"=${context.organizationId}::uuid AND a.id=${assignmentId}::uuid
      AND a.status='ASSIGNED' AND v.status='EFFECTIVE' AND d."currentVersionId"=v.id
  `;
  return row ? {...row, dueAt:row.dueAt?.toISOString()??null, assignedAt:row.assignedAt.toISOString()} : null;
}
