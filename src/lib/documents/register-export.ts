import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { orderedFolders, type FolderNode } from "../folders/library-tree";
import { commercialCsv } from "../platform/commercial-csv";
import { requireAuthorization, type AuthorizationContext } from "../security/authorization";
import { type DocumentLibraryScope } from "./library-scope";
import { type ListedDocumentVersion } from "./query";
import { PrismaDocumentQueryStore } from "./query-store";

export const documentRegisterLimit = 5000;
export class DocumentRegisterError extends Error {}
type RegisterRow = ListedDocumentVersion & {folderId?:string|null};
type Folder = Omit<FolderNode,"documentCount">;

export function renderDocumentRegister(rows:readonly RegisterRow[], folders:readonly Folder[], scope:DocumentLibraryScope, observedAt:Date) {
  if (rows.length > documentRegisterLimit) throw new DocumentRegisterError("More than 5,000 revisions match. Narrow the folder, search or status before exporting.");
  const paths = new Map(orderedFolders(folders.map(folder=>({...folder,documentCount:0}))).map(folder=>[folder.id,folder.path]));
  const folderLabel = scope.folderId === "unfiled" ? "Unfiled" : scope.folderId ? paths.get(scope.folderId) : "All documents";
  if (!folderLabel) throw new DocumentRegisterError("The selected folder is no longer available.");
  for (const row of rows) {
    if (row.folderId === undefined || (row.folderId !== null && !paths.has(row.folderId))) throw new DocumentRegisterError("Document folder context is unavailable. Refresh and try again.");
  }
  return commercialCsv([
    ["Controlled document register — metadata only"],
    ["Observed at (UTC)",observedAt.toISOString()],
    ["Folder scope (direct placement)",folderLabel],
    ["Search",scope.query??""],
    ["Status",scope.status??"All statuses"],
    ["Linked document",scope.documentId??"All documents"],
    ["Revision count",rows.length],
    [],
    ["Document number","Title","Type","Folder","Version number","Revision label","Status","Author","Effective at (UTC)","Review due (UTC)","Created at (UTC)","Document ID","Revision ID"],
    ...rows.map(row=>[row.documentNumber,row.title,row.type,row.folderId?paths.get(row.folderId):"Unfiled",row.versionNumber,row.revisionLabel,row.status,row.owner,row.effectiveAt?.toISOString(),row.reviewDueAt?.toISOString(),row.createdAt.toISOString(),row.documentId,row.id]),
  ]);
}

export async function exportDocumentRegister(context:AuthorizationContext,input:{organizationId:string;scope:DocumentLibraryScope}) {
  requireAuthorization(context,{organizationId:input.organizationId,permission:"document.read"});
  requireAuthorization(context,{organizationId:input.organizationId,permission:"report.export"});
  const {organizationId}=input;
  const scope = {...input.scope,query:input.scope.query?.trim()||undefined,
    folderId:input.scope.folderId?.toLowerCase(),documentId:input.scope.documentId?.toLowerCase()};
  return db.$transaction(async tx=>{
    const [clock] = await tx.$queryRaw<{observedAt:Date}[]>(Prisma.sql`SELECT CURRENT_TIMESTAMP AS "observedAt"`);
    const folders=await tx.$queryRaw<Folder[]>(Prisma.sql`SELECT id,"parentFolderId",name FROM "DocumentFolder" WHERE "organizationId"=${organizationId}::uuid`);
    const rows=await new PrismaDocumentQueryStore(tx).list({organizationId,...scope,limit:documentRegisterLimit+1,includeFolder:true});
    const csv=renderDocumentRegister(rows,folders,scope,clock.observedAt);
    const sha256=createHash("sha256").update(csv,"utf8").digest("hex");
    await tx.auditEvent.create({data:{organizationId,actorUserId:context.userId,action:"DOCUMENT_REGISTER_EXPORTED",entityType:"DocumentRegister",newHash:sha256,metadata:{
      folderId:scope.folderId??null,documentId:scope.documentId??null,query:scope.query??null,status:scope.status??null,rowCount:rows.length,
      observedAt:clock.observedAt.toISOString(),sha256,
    }}});
    return {csv,sha256,rowCount:rows.length};
  },{isolationLevel:"RepeatableRead"});
}
