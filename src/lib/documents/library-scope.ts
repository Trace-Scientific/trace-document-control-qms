import { z } from "zod";

export const currentRevisionStatuses = ["DRAFT","IN_REVIEW","APPROVED","EFFECTIVE"] as const;
export const documentLibraryScope = z.object({
  query: z.string().max(100).trim().optional(),
  status: z.enum([...currentRevisionStatuses,"SUPERSEDED","RETIRED","CURRENT","REVIEW_DUE"]).optional(),
  folderId: z.union([z.string().uuid(), z.literal("unfiled")]).optional(),
  documentId: z.string().uuid().optional(),
  includeSubfolders: z.literal("true").optional(),
});
export type DocumentLibraryScope = z.infer<typeof documentLibraryScope>;

export function validFolderScope(scope: Pick<DocumentLibraryScope,"folderId"|"includeSubfolders">) {
  return !scope.includeSubfolders || Boolean(scope.folderId && scope.folderId !== "unfiled");
}
export function libraryStatusLabel(status:DocumentLibraryScope["status"]) {
  return status==="CURRENT" ? "Current and in-process" : status==="REVIEW_DUE" ? "Review date passed (effective revisions)" : status??"All statuses";
}
export function matchesLibraryStatus(status:DocumentLibraryScope["status"], rowStatus:string, reviewDueAt:Date|null, observedAt:Date) {
  if(status==="REVIEW_DUE")return rowStatus==="EFFECTIVE"&&reviewDueAt!==null&&reviewDueAt<observedAt;
  return !status || (status==="CURRENT" ? currentRevisionStatuses.some(value=>value===rowStatus) : status===rowStatus);
}

/** The register and library share precisely the same filters; pagination is separate. */
export function documentLibraryParams(input: {query:string;filter:string;folderId:string;documentId:string;includeSubfolders?:boolean}) {
  const params = new URLSearchParams();
  if (input.folderId) params.set("folderId", input.folderId);
  if (input.includeSubfolders && input.folderId && input.folderId!=="unfiled") params.set("includeSubfolders","true");
  if (input.documentId) params.set("documentId", input.documentId);
  if (input.query.trim()) params.set("query", input.query.trim());
  if (input.filter !== "ALL") params.set("status", input.filter);
  return params;
}
