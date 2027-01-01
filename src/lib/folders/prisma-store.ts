import { Prisma } from "@prisma/client";
import { db } from "../db";
import {folderFilingPageSize,type FolderFilingInput,type FolderFilingDocument} from "./filing";
import type { FolderStore } from "./service";
import { FolderValidationError } from "./service";
import {laboratoryFolderTemplate,type FolderNode} from "./library-tree";

export class PrismaFolderStore implements FolderStore {
  async list(organizationId: string) {
    const [folders, placements, documents] = await Promise.all([
      db.$queryRaw<Array<{ id: string; parentFolderId: string | null; name: string }>>(Prisma.sql`
        SELECT "id", "parentFolderId", "name" FROM "DocumentFolder"
        WHERE "organizationId" = ${organizationId}::uuid ORDER BY lower("name"), "id"`),
      db.$queryRaw<Array<{ documentId: string; folderId: string }>>(Prisma.sql`
        SELECT "documentId", "folderId" FROM "DocumentFolderPlacement"
        WHERE "organizationId" = ${organizationId}::uuid`),
      db.document.findMany({
        where: { organizationId },
        select: { id: true, documentNumber: true, title: true },
        orderBy: [{ documentNumber: "asc" }, { title: "asc" }],
      }),
    ]);
    const folderByDocument = new Map(placements.map((row) => [row.documentId, row.folderId]));
    const countByFolder = new Map<string, number>();
    for (const row of placements) countByFolder.set(row.folderId, (countByFolder.get(row.folderId) ?? 0) + 1);
    return {
      folders: folders.map((row) => ({ ...row, documentCount: countByFolder.get(row.id) ?? 0 })),
      documents: documents.map((row) => ({ documentId: row.id, documentNumber: row.documentNumber, title: row.title, folderId: folderByDocument.get(row.id) ?? null })),
    };
  }

  /** One read snapshot, without transferring every document title to the navigator. */
  async tree(organizationId:string){
    return db.$transaction(async tx=>{
      const folders=await tx.$queryRaw<FolderNode[]>(Prisma.sql`
        SELECT f.id,f."parentFolderId",f.name,count(p."documentId")::int AS "documentCount"
        FROM "DocumentFolder" f LEFT JOIN "DocumentFolderPlacement" p
          ON p."organizationId"=f."organizationId" AND p."folderId"=f.id
        WHERE f."organizationId"=${organizationId}::uuid GROUP BY f.id ORDER BY lower(f.name),f.id`);
      const [counts]=await tx.$queryRaw<{totalDocuments:number;unfiledDocuments:number}[]>(Prisma.sql`
        SELECT count(*)::int AS "totalDocuments",count(*) FILTER(WHERE p."documentId" IS NULL)::int AS "unfiledDocuments"
        FROM "Document" d LEFT JOIN "DocumentFolderPlacement" p ON p."organizationId"=d."organizationId" AND p."documentId"=d.id
        WHERE d."organizationId"=${organizationId}::uuid`);
      return {folders,...counts};
    },{isolationLevel:"RepeatableRead"});
  }

  /** Identity-level filing search. Count and rows share one tenant-owned observation;
   * query text is literal, not a LIKE pattern and never a revision multiplier. */
  async filingPage(organizationId:string,input:FolderFilingInput){
    return db.$transaction(async tx=>{
      const scope=Prisma.sql`FROM "Document" d LEFT JOIN "DocumentFolderPlacement" p
        ON p."organizationId"=d."organizationId" AND p."documentId"=d.id
        WHERE d."organizationId"=${organizationId}::uuid
        ${input.folderId==="unfiled"?Prisma.sql`AND p."documentId" IS NULL`:input.folderId?Prisma.sql`AND p."folderId"=${input.folderId}::uuid`:Prisma.empty}
        ${input.query?Prisma.sql`AND (strpos(lower(d."documentNumber"),lower(${input.query}))>0 OR strpos(lower(d.title),lower(${input.query}))>0)`:Prisma.empty}`;
      const [count]=await tx.$queryRaw<{total:number;observedAt:Date}[]>(Prisma.sql`SELECT count(*)::int AS total,CURRENT_TIMESTAMP AS "observedAt" ${scope}`);
      const offset=(input.page-1)*folderFilingPageSize;
      const rows=await tx.$queryRaw<FolderFilingDocument[]>(Prisma.sql`SELECT d.id AS "documentId",d."documentNumber",d.title,p."folderId"
        ${scope} ORDER BY d."documentNumber",d.id LIMIT ${folderFilingPageSize} OFFSET ${offset}`);
      return {rows,total:count.total,page:input.page,pageSize:folderFilingPageSize,hasMore:offset+rows.length<count.total,observedAt:count.observedAt.toISOString()};
    },{isolationLevel:"RepeatableRead"});
  }

  /** Explicit, additive, idempotent setup. Existing names, placements and
   * document revisions are never changed. Every new folder has an audit event. */
  async ensureLaboratoryFolders({organizationId,actorUserId,occurredAt}:{organizationId:string;actorUserId:string;occurredAt:Date}){
    return db.$transaction(async tx=>{
      let created=0,reused=0;
      async function ensure(name:string,parentFolderId:string|null){
        const [inserted]=await tx.$queryRaw<{id:string}[]>(Prisma.sql`
          INSERT INTO "DocumentFolder" ("organizationId","parentFolderId",name,"createdByUserId","createdAt","updatedAt")
          VALUES (${organizationId}::uuid,${parentFolderId}::uuid,${name},${actorUserId}::uuid,${occurredAt},${occurredAt})
          ON CONFLICT DO NOTHING RETURNING id`);
        if(inserted){
          await tx.auditEvent.create({data:{organizationId,actorUserId,action:"DOCUMENT_FOLDER_CREATED",entityType:"DocumentFolder",
            entityId:inserted.id,occurredAt,metadata:{name,parentFolderId,source:"LABORATORY_STARTER"}}});
          created++;return inserted.id;
        }
        const [existing]=await tx.$queryRaw<{id:string}[]>(Prisma.sql`
          SELECT id FROM "DocumentFolder" WHERE "organizationId"=${organizationId}::uuid
            AND "parentFolderId" IS NOT DISTINCT FROM ${parentFolderId}::uuid AND lower(btrim(name))=lower(btrim(${name}))
          FOR KEY SHARE`);
        if(!existing)throw new FolderValidationError("Folder structure changed; refresh and retry");
        reused++;return existing.id;
      }
      for(const node of laboratoryFolderTemplate){
        const parent=await ensure(node.name,null);
        for(const name of node.children)await ensure(name,parent);
      }
      return {created,reused};
    });
  }

  async createFolder(input: { organizationId: string; parentFolderId: string | null; name: string; actorUserId: string; occurredAt: Date }) {
    return db.$transaction(async (tx) => {
      if (input.parentFolderId) {
        const parent = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT "id" FROM "DocumentFolder" WHERE "organizationId"=${input.organizationId}::uuid AND "id"=${input.parentFolderId}::uuid`);
        if (!parent.length) throw new Error("Access denied");
      }
      const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        INSERT INTO "DocumentFolder" ("organizationId", "parentFolderId", "name", "createdByUserId", "createdAt", "updatedAt")
        VALUES (${input.organizationId}::uuid, ${input.parentFolderId}::uuid, ${input.name}, ${input.actorUserId}::uuid, ${input.occurredAt}, ${input.occurredAt}) RETURNING "id"`);
      const id = rows[0]!.id;
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "DOCUMENT_FOLDER_CREATED", entityType: "DocumentFolder", entityId: id, occurredAt: input.occurredAt, metadata: { name: input.name, parentFolderId: input.parentFolderId } as Prisma.InputJsonValue } });
      return { id };
    });
  }

  async renameFolder(input: { organizationId: string; folderId: string; name: string; actorUserId: string; occurredAt: Date }) {
    await db.$transaction(async (tx) => {
      const prior = await tx.$queryRaw<Array<{ name: string }>>(Prisma.sql`SELECT "name" FROM "DocumentFolder" WHERE "organizationId"=${input.organizationId}::uuid AND "id"=${input.folderId}::uuid`);
      if (!prior.length) throw new Error("Access denied");
      await tx.$executeRaw(Prisma.sql`UPDATE "DocumentFolder" SET "name"=${input.name}, "updatedAt"=${input.occurredAt} WHERE "organizationId"=${input.organizationId}::uuid AND "id"=${input.folderId}::uuid`);
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "DOCUMENT_FOLDER_RENAMED", entityType: "DocumentFolder", entityId: input.folderId, occurredAt: input.occurredAt, metadata: { priorName: prior[0]!.name, name: input.name } as Prisma.InputJsonValue } });
    }).catch((error) => { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new FolderValidationError("A sibling folder with that name already exists"); throw error; });
  }

  async moveFolder(input: { organizationId: string; folderId: string; parentFolderId: string | null; actorUserId: string; occurredAt: Date }) {
    await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; parentFolderId: string | null; name: string }>>(Prisma.sql`SELECT "id", "parentFolderId", "name" FROM "DocumentFolder" WHERE "organizationId"=${input.organizationId}::uuid`);
      const folder = rows.find((row) => row.id === input.folderId);
      if (!folder) throw new Error("Access denied");
      if (input.parentFolderId === input.folderId) throw new FolderValidationError("A folder cannot be its own parent");
      if (input.parentFolderId && !rows.some((row) => row.id === input.parentFolderId)) throw new Error("Access denied");
      let current = input.parentFolderId;
      const seen = new Set<string>();
      while (current) {
        if (current === input.folderId) throw new FolderValidationError("A folder cannot be moved into one of its descendants");
        if (seen.has(current)) throw new FolderValidationError("Folder hierarchy is invalid");
        seen.add(current);
        current = rows.find((row) => row.id === current)?.parentFolderId ?? null;
      }
      await tx.$executeRaw(Prisma.sql`UPDATE "DocumentFolder" SET "parentFolderId"=${input.parentFolderId}::uuid, "updatedAt"=${input.occurredAt} WHERE "organizationId"=${input.organizationId}::uuid AND "id"=${input.folderId}::uuid`);
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "DOCUMENT_FOLDER_MOVED", entityType: "DocumentFolder", entityId: input.folderId, occurredAt: input.occurredAt, metadata: { priorParentFolderId: folder.parentFolderId, parentFolderId: input.parentFolderId } as Prisma.InputJsonValue } });
    }).catch((error) => { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new FolderValidationError("A sibling folder with that name already exists"); throw error; });
  }

  async deleteFolder(input: { organizationId: string; folderId: string; actorUserId: string; occurredAt: Date }) {
    await db.$transaction(async (tx) => {
      const folders = await tx.$queryRaw<Array<{ id: string; parentFolderId: string | null; name: string }>>(Prisma.sql`SELECT "id", "parentFolderId", "name" FROM "DocumentFolder" WHERE "organizationId"=${input.organizationId}::uuid`);
      const folder = folders.find((row) => row.id === input.folderId);
      if (!folder) throw new Error("Access denied");
      if (folders.some((row) => row.parentFolderId === input.folderId)) throw new FolderValidationError("Folder must have no subfolders before deletion");
      const placements = await tx.$queryRaw<Array<{ documentId: string }>>(Prisma.sql`SELECT "documentId" FROM "DocumentFolderPlacement" WHERE "organizationId"=${input.organizationId}::uuid AND "folderId"=${input.folderId}::uuid LIMIT 1`);
      if (placements.length) throw new FolderValidationError("Folder must contain no documents before deletion");
      await tx.$executeRaw(Prisma.sql`DELETE FROM "DocumentFolder" WHERE "organizationId"=${input.organizationId}::uuid AND "id"=${input.folderId}::uuid`);
      await tx.auditEvent.create({ data: { organizationId: input.organizationId, actorUserId: input.actorUserId, action: "DOCUMENT_FOLDER_DELETED", entityType: "DocumentFolder", entityId: input.folderId, occurredAt: input.occurredAt, metadata: { name: folder.name, parentFolderId: folder.parentFolderId } as Prisma.InputJsonValue } });
    });
  }

  async placeDocument(input: Parameters<FolderStore["placeDocument"]>[0]) {
    await this.placeSelected({...input,folderId:input.folderId?.toLowerCase()??null,documents:[{documentId:input.documentId.toLowerCase()}]});
  }

  async placeDocuments(input:Parameters<FolderStore["placeDocuments"]>[0]){
    return this.placeSelected(input);
  }

  private async placeSelected(input:{organizationId:string;documents:{documentId:string;expectedFolderId?:string|null}[];
    folderId:string|null;actorUserId:string;occurredAt:Date;reason?:string}){
    return db.$transaction(async tx=>{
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
          ...(input.reason?{reason:input.reason}:{}),metadata:{priorFolderId:row.priorFolderId,folderId:input.folderId,...(input.reason?{source:"FILING_REGISTER",selectionSize:ids.length}:{})}}});
      }
      return {changed:changes.length,unchanged:ids.length-changes.length};
    },{timeout:30000});
  }
}
