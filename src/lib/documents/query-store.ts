import { Prisma } from "@prisma/client";
import { db } from "../db";
import {currentRevisionStatuses} from "./library-scope";
import type { DocumentQueryStore,ListedDocumentVersion } from "./query";
export class PrismaDocumentQueryStore implements DocumentQueryStore {
  constructor(private readonly queryClient: Pick<Prisma.TransactionClient,"$queryRaw"> = db) {}
  async list(input: Parameters<DocumentQueryStore["list"]>[0] & {includeFolder?:boolean}) {
    // Use relational predicates in the bounded database query rather than
    // materializing every document identity in a folder before paging.
    return this.queryClient.$queryRaw<(ListedDocumentVersion & {folderId?:string|null})[]>(Prisma.sql`
      ${input.includeSubfolders?Prisma.sql`WITH RECURSIVE folder_scope(id) AS (
        SELECT f.id FROM "DocumentFolder" f WHERE f."organizationId"=${input.organizationId}::uuid AND f.id=${input.folderId}::uuid
        UNION
        SELECT child.id FROM "DocumentFolder" child JOIN folder_scope parent ON child."parentFolderId"=parent.id
          WHERE child."organizationId"=${input.organizationId}::uuid
      )`:Prisma.empty}
      SELECT v.id,v."documentId",d."documentNumber",d.title,t.name AS type,
        v."versionNumber",v."revisionLabel",v.status::text AS status,
        u."firstName"||' '||u."lastName" AS owner,v."effectiveAt",v."reviewDueAt",v."createdAt"
        ${input.attachment==="unbound"?Prisma.sql`,v."lockVersion"`:Prisma.empty}
        ${input.includeFolder?Prisma.sql`,p."folderId"`:Prisma.empty}
      FROM "DocumentVersion" v
      JOIN "Document" d ON d."organizationId"=v."organizationId" AND d.id=v."documentId"
      JOIN "DocumentType" t ON t."organizationId"=d."organizationId" AND t.id=d."documentTypeId"
      JOIN "User" u ON u."organizationId"=v."organizationId" AND u.id=v."authoredByUserId"
      ${input.includeFolder?Prisma.sql`LEFT JOIN "DocumentFolderPlacement" p ON p."organizationId"=v."organizationId" AND p."documentId"=v."documentId"`:Prisma.empty}
      WHERE v."organizationId"=${input.organizationId}::uuid
        ${input.status==="REVIEW_DUE"?Prisma.sql`AND v.status='EFFECTIVE' AND v."reviewDueAt"<CURRENT_TIMESTAMP(3)`:input.status==="CURRENT"?Prisma.sql`AND v.status IN (${Prisma.join(currentRevisionStatuses.map(status=>Prisma.sql`${status}::"DocumentVersionStatus"`))})`:input.status?Prisma.sql`AND v.status=${input.status}::"DocumentVersionStatus"`:Prisma.empty}
        ${input.documentId?Prisma.sql`AND v."documentId"=${input.documentId}::uuid`:Prisma.empty}
        ${input.attachment==="unbound"?Prisma.sql`AND v."fileId" IS NULL AND v.status='DRAFT'`:Prisma.empty}
        ${input.folderId==="unfiled"?Prisma.sql`AND NOT EXISTS(SELECT 1 FROM "DocumentFolderPlacement" p WHERE
          p."organizationId"=v."organizationId" AND p."documentId"=v."documentId")`
          :input.folderId?Prisma.sql`AND EXISTS(SELECT 1 FROM "DocumentFolderPlacement" p WHERE
          p."organizationId"=v."organizationId" AND p."documentId"=v."documentId" AND ${input.includeSubfolders?Prisma.sql`p."folderId" IN (SELECT id FROM folder_scope)`:Prisma.sql`p."folderId"=${input.folderId}::uuid`})`:Prisma.empty}
        ${input.cursor?Prisma.sql`AND (v."createdAt",v.id)<(${input.cursor.createdAt},${input.cursor.id}::uuid)`:Prisma.empty}
        ${input.query?Prisma.sql`AND (strpos(lower(d."documentNumber"),lower(${input.query}))>0 OR
          strpos(lower(d.title),lower(${input.query}))>0 OR strpos(lower(t.name),lower(${input.query}))>0)`:Prisma.empty}
      ORDER BY v."createdAt" DESC,v.id DESC LIMIT ${input.limit}`);
  }
  async listTypes(organizationId: string) {
    return db.documentType.findMany({
      where: { organizationId, active: true },
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
    });
  }
  async detail(organizationId: string, versionId: string) {
    const selected = await db.documentVersion.findFirst({
      where: { organizationId, id: versionId },
      select: { documentId: true },
    });
    if (!selected) return null;
    const rows = await db.documentVersion.findMany({
      where: { organizationId, documentId: selected.documentId },
      select: {
        id: true,
        documentId: true,
        versionNumber: true,
        revisionLabel: true,
        status: true,
        lockVersion: true,
        contentText: true,
        contentHash: true,
        changeSummary: true,
        effectiveAt: true,
        reviewDueAt: true,
        createdAt: true,
        document: {
          select: {
            documentNumber: true,
            title: true,
            documentType: { select: { name: true } },
          },
        },
        author: { select: { firstName: true, lastName: true } },
        file: {
          select: {
            id: true,
            originalName: true,
            mimeType: true,
            sha256: true,
            status: true,
          },
        },
      },
      orderBy: [{ versionNumber: "desc" }, { createdAt: "desc" }],
    });
    const versions = rows.map((row) => ({
        id: row.id,
        documentId: row.documentId,
        documentNumber: row.document.documentNumber,
        title: row.document.title,
        type: row.document.documentType.name,
        versionNumber: row.versionNumber,
        revisionLabel: row.revisionLabel,
        status: row.status,
        lockVersion: row.lockVersion,
        owner: `${row.author.firstName} ${row.author.lastName}`,
        contentText: row.contentText,
        contentHash: row.contentHash,
        changeSummary: row.changeSummary,
        effectiveAt: row.effectiveAt,
        reviewDueAt: row.reviewDueAt,
        createdAt: row.createdAt,
        file: row.file,
      })),
      versionIds = versions.map((row) => row.id);
    const [tasks, reviewerRows] = await Promise.all([
      db.workflowTask.findMany({
        where: {
          organizationId,
          workflow: {
            entityType: "DocumentVersion",
            entityId: { in: versionIds },
          },
        },
        select: {
          id: true,
          stepKey: true,
          status: true,
          dueAt: true,
          decision: true,
          comments: true,
          createdAt: true,
          workflow: { select: { entityId: true } },
          assignee: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      db.user.findMany({
        where: {
          organizationId,
          status: "ACTIVE",
          roles: {
            some: {
              role: {
                permissions: {
                  some: {
                    permission: {
                      key: { in: ["document.review", "document.approve"] },
                    },
                  },
                },
              },
            },
          },
        },
        select: { id: true, firstName: true, lastName: true },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      }),
    ]);
    const assignments = tasks.map((task) => ({
        id: task.id,
        stepKey: task.stepKey,
        versionId: task.workflow.entityId,
        status: task.status,
        dueAt: task.dueAt,
        decision: task.decision,
        comments: task.comments,
        assignee: task.assignee
          ? {
              id: task.assignee.id,
              name: `${task.assignee.firstName} ${task.assignee.lastName}`,
            }
          : null,
        createdAt: task.createdAt,
      })),
      reviewers = reviewerRows.map((row) => ({
        id: row.id,
        name: `${row.firstName} ${row.lastName}`,
      }));
    return {
      selected: versions.find((row) => row.id === versionId)!,
      versions,
      assignments,
      reviewers,
    };
  }
}
