import {Prisma} from "@prisma/client";
import {FolderValidationError} from "./service";

/** Shared identity-level placement inside the caller's transaction. The draft
 * creation path owns the new identity; other placement paths lock it here.
 * The caller must first authorize the operation. */
export async function placeSelectedDocuments(tx:Prisma.TransactionClient,input:{organizationId:string;documents:{documentId:string;expectedFolderId?:string|null}[];
  folderId:string|null;actorUserId:string;occurredAt:Date;reason?:string;source?:"FILING_REGISTER"|"DRAFT_CREATION"}){
      // All placement paths lock identity rows in the same canonical order.
      // Verify every target and prior observation before making any changes.
      const ids=input.documents.map(row=>row.documentId);
      const locked=await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT id FROM "Document"
        WHERE "organizationId"=${input.organizationId}::uuid AND id IN (${Prisma.join(ids.map(id=>Prisma.sql`${id}::uuid`))})
        ORDER BY id FOR UPDATE`);
      if(locked.length!==ids.length)throw new Error("Access denied");
      if(input.folderId){
        const [folder]=await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT id FROM "DocumentFolder"
          WHERE "organizationId"=${input.organizationId}::uuid AND id=${input.folderId}::uuid FOR KEY SHARE`);
        if(!folder)throw new Error("Access denied");
      }
      const placements=await tx.$queryRaw<{documentId:string;folderId:string}[]>(Prisma.sql`SELECT "documentId","folderId" FROM "DocumentFolderPlacement"
        WHERE "organizationId"=${input.organizationId}::uuid AND "documentId" IN (${Prisma.join(ids.map(id=>Prisma.sql`${id}::uuid`))})`);
      const previous=new Map(placements.map(row=>[row.documentId,row.folderId]));
      const changes=input.documents.map(row=>({...row,priorFolderId:previous.get(row.documentId)??null})).filter(row=>row.priorFolderId!==input.folderId);
      // Rows already at the destination are safe no-ops (including retry after
      // a lost response). A conflicting different placement aborts the batch.
      if(changes.some(row=>row.expectedFolderId!==undefined&&row.expectedFolderId!==row.priorFolderId))
        throw new FolderValidationError("A selected document changed folder. Refresh the filing register and review all selections before retrying.");
      for(const row of changes){
        if(input.folderId)await tx.$executeRaw(Prisma.sql`
          INSERT INTO "DocumentFolderPlacement" ("organizationId","documentId","folderId","placedByUserId","placedAt")
          VALUES (${input.organizationId}::uuid,${row.documentId}::uuid,${input.folderId}::uuid,${input.actorUserId}::uuid,${input.occurredAt})
          ON CONFLICT ("organizationId","documentId") DO UPDATE SET "folderId"=EXCLUDED."folderId","placedByUserId"=EXCLUDED."placedByUserId","placedAt"=EXCLUDED."placedAt"`);
        else await tx.$executeRaw(Prisma.sql`DELETE FROM "DocumentFolderPlacement" WHERE "organizationId"=${input.organizationId}::uuid AND "documentId"=${row.documentId}::uuid`);
        await tx.auditEvent.create({data:{organizationId:input.organizationId,actorUserId:input.actorUserId,action:"DOCUMENT_FOLDER_PLACEMENT_CHANGED",entityType:"Document",entityId:row.documentId,occurredAt:input.occurredAt,
          ...(input.reason?{reason:input.reason}:{}),metadata:{priorFolderId:row.priorFolderId,folderId:input.folderId,...(input.reason?{source:input.source??"FILING_REGISTER",selectionSize:ids.length}:{})}}});
      }
      return {changed:changes.length,unchanged:ids.length-changes.length};
}
