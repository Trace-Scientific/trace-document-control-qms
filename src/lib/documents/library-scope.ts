import { z } from "zod";

export const documentLibraryScope = z.object({
  query: z.string().max(100).trim().optional(),
  status: z.enum(["DRAFT","IN_REVIEW","APPROVED","EFFECTIVE","SUPERSEDED","RETIRED"]).optional(),
  folderId: z.union([z.string().uuid(), z.literal("unfiled")]).optional(),
  documentId: z.string().uuid().optional(),
});
export type DocumentLibraryScope = z.infer<typeof documentLibraryScope>;

/** The register and library share precisely the same filters; pagination is separate. */
export function documentLibraryParams(input: {query:string;filter:string;folderId:string;documentId:string}) {
  const params = new URLSearchParams();
  if (input.folderId) params.set("folderId", input.folderId);
  if (input.documentId) params.set("documentId", input.documentId);
  if (input.query.trim()) params.set("query", input.query.trim());
  if (input.filter !== "ALL") params.set("status", input.filter);
  return params;
}
