import {z} from "zod";

const uuid=z.uuid().transform(v=>v.toLowerCase());
export const folderFilingPageSize=50;
export const folderFilingPageLimit=100000;
export const folderFilingInput=z.object({
  query:z.string().trim().max(200).default(""),
  folderId:z.union([uuid,z.literal("unfiled")]).optional(),
  page:z.string().regex(/^[1-9][0-9]{0,5}$/).transform(Number).pipe(z.number().max(folderFilingPageLimit)).default(1),
}).strict();
export const folderPlacementInput=z.object({
  operation:z.literal("PLACE_DOCUMENTS"),
  folderId:uuid.nullable(),
  documents:z.array(z.object({documentId:uuid,expectedFolderId:uuid.nullable()}).strict()).min(1).max(folderFilingPageSize)
    .refine(rows=>new Set(rows.map(row=>row.documentId)).size===rows.length,"Select each document only once"),
  reason:z.string().trim().min(1).max(500),
}).strict();

export type FolderFilingInput=z.output<typeof folderFilingInput>;
export type FolderPlacementItem=z.output<typeof folderPlacementInput>["documents"][number];
export type FolderPlacementInput=z.output<typeof folderPlacementInput>;
export type FolderFilingDocument={documentId:string;documentNumber:string;title:string;folderId:string|null};
export type FolderFilingPage={rows:FolderFilingDocument[];total:number;page:number;pageSize:number;hasMore:boolean;observedAt:string};

/** Exact identity-level observation, with available folder paths from the same read snapshot. */
export type DocumentPlacementObservation={documentId:string;folderId:string|null;folders:import("./library-tree").FolderSelection[]};
